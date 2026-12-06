import 'dotenv/config'
import express, { type Request, type Response } from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from './prisma.js'
import { authenticate, authorize, createAccessToken, createRefreshToken, hashPassword, verifyPassword, type AuthUser } from './auth.js'

const app = express()
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://127.0.0.1:5173', credentials: true }))
app.use(express.json({ limit: '2mb' }))
app.use(cookieParser())

const isManagerOrReceptionist = authorize('MANAGER', 'RECEPTIONIST')

async function audit(req: Request, action: string, entityType: string, entityId?: string, details?: string) {
  await prisma.auditLog.create({
    data: { userId: req.auth?.id, action, entityType, entityId, details, ipAddress: req.ip }
  })
}

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({ status: 'ok', service: 'Shifaa API', database: 'connected' })
  } catch {
    res.status(503).json({
      status: 'degraded',
      service: 'Shifaa API',
      database: 'disconnected',
      message: 'PostgreSQL غير متصل. راجع DATABASE_URL وشغّل قاعدة shifaa.'
    })
  }
})

app.post('/api/auth/register', async (req, res) => {
  const schema = z.object({
    fullName: z.string().trim().min(3),
    email: z.string().email(),
    username: z.string().trim().min(3).optional(),
    phone: z.string().trim().optional(),
    nationalId: z.string().trim().min(5),
    password: z.string().min(8),
    confirmPassword: z.string()
  }).refine((value) => value.password === value.confirmPassword, { message: 'كلمتا المرور غير متطابقتين', path: ['confirmPassword'] })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message || 'بيانات التسجيل غير صحيحة' })
    return
  }
  const value = parsed.data
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email: value.email }, { username: value.username || value.email }] }
  })
  if (existing) {
    res.status(409).json({ message: 'البريد الإلكتروني أو اسم المستخدم مسجل بالفعل' })
    return
  }
  if (await prisma.patient.findUnique({ where: { nationalId: value.nationalId } })) {
    res.status(409).json({ message: 'رقم الهوية مسجل بالفعل' })
    return
  }
  try {
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const passwordHash = await hashPassword(value.password)
      const refreshToken = createRefreshToken()
      const user = await tx.user.create({
        data: {
          email: value.email,
          username: value.username || value.email,
          phone: value.phone,
          fullName: value.fullName,
          role: 'PATIENT',
          passwordHash,
          refreshToken
        }
      })
      await tx.patient.create({
        data: { userId: user.id, nationalId: value.nationalId }
      })
      return { user, refreshToken }
    })
    const authUser: AuthUser = { id: result.user.id, role: result.user.role, fullName: result.user.fullName }
    res.cookie('refreshToken', result.refreshToken, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 7 * 24 * 60 * 60 * 1000 })
    res.status(201).json({ accessToken: createAccessToken(authUser), user: authUser })
  } catch {
    res.status(500).json({ message: 'تعذر إنشاء الحساب' })
  }
})

app.post('/api/auth/login', async (req, res) => {
  const schema = z.object({ identifier: z.string().trim().min(1), password: z.string().min(1), remember: z.boolean().optional() })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'أدخل البريد الإلكتروني أو اسم المستخدم وكلمة المرور' })
    return
  }
  let user
  try {
    user = await prisma.user.findFirst({
      where: { OR: [{ email: parsed.data.identifier }, { username: parsed.data.identifier }] }
    })
  } catch {
    res.status(503).json({ message: 'قاعدة بيانات PostgreSQL غير متصلة. شغّل قاعدة shifaa ثم أعد المحاولة.' })
    return
  }
  if (!user || !user.isActive || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ message: 'بيانات الدخول غير صحيحة أو الحساب غير مفعل' })
    return
  }
  const refreshToken = createRefreshToken()
  await prisma.user.update({ where: { id: user.id }, data: { refreshToken, lastLoginAt: new Date() } })
  const authUser: AuthUser = { id: user.id, role: user.role, fullName: user.fullName }
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: parsed.data.remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  })
  res.json({ accessToken: createAccessToken(authUser), user: authUser })
})

app.post('/api/auth/logout', authenticate, async (req, res) => {
  await prisma.user.updateMany({ where: { id: req.auth!.id }, data: { refreshToken: null } })
  res.clearCookie('refreshToken')
  res.json({ message: 'تم تسجيل الخروج بنجاح' })
})

app.get('/api/auth/me', authenticate, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.id },
    include: { patient: true, doctor: { include: { specialty: true } } }
  })
  if (!user) {
    res.status(401).json({ message: 'المستخدم غير موجود' })
    return
  }
  res.json({ id: user.id, fullName: user.fullName, email: user.email, phone: user.phone, role: user.role, patient: user.patient, doctor: user.doctor })
})

app.post('/api/refresh', async (req, res) => {
  const token = req.cookies?.refreshToken
  if (!token) {
    res.status(401).json({ message: 'انتهت الجلسة' })
    return
  }
  const user = await prisma.user.findFirst({ where: { refreshToken: token, isActive: true } })
  if (!user) {
    res.clearCookie('refreshToken')
    res.status(401).json({ message: 'الجلسة غير صالحة' })
    return
  }
  const authUser: AuthUser = { id: user.id, role: user.role, fullName: user.fullName }
  res.json({ accessToken: createAccessToken(authUser), user: authUser })
})

app.use('/api', authenticate)
app.use('/api', (_req, res, next) => {
  const json = res.json.bind(res)
  res.json = (body: unknown) => json(stripSensitiveFields(body))
  next()
})

function stripSensitiveFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveFields)
  if (value && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return value
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== 'passwordHash' && key !== 'refreshToken')
        .map(([key, item]) => [key, stripSensitiveFields(item)])
    )
  }
  return value
}

app.get('/api/dashboard', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR', 'PATIENT'), async (req, res) => {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  const role = req.auth!.role
  let appointmentWhere: Prisma.AppointmentWhereInput = { scheduledAt: { gte: start, lt: end } }
  let patientId: string | undefined
  let doctorId: string | undefined

  if (role === 'DOCTOR') {
    doctorId = (await prisma.doctor.findUnique({ where: { userId: req.auth!.id }, select: { id: true } }))?.id
    appointmentWhere = { ...appointmentWhere, doctorId }
  } else if (role === 'PATIENT') {
    patientId = (await prisma.patient.findUnique({ where: { userId: req.auth!.id }, select: { id: true } }))?.id
    appointmentWhere = {
      patientId,
      scheduledAt: { gte: new Date() },
      status: { in: ['BOOKED', 'CHECKED_IN'] }
    }
  }

  const [appointmentsToday, patients, doctors, revenue, statuses, appointmentRows] = await Promise.all([
    prisma.appointment.count({ where: appointmentWhere }),
    role === 'MANAGER' || role === 'RECEPTIONIST' ? prisma.patient.count({ where: { isActive: true } }) : Promise.resolve(0),
    role === 'MANAGER' || role === 'RECEPTIONIST' ? prisma.doctor.count({ where: { isActive: true } }) : Promise.resolve(0),
    role === 'MANAGER' || role === 'RECEPTIONIST'
      ? prisma.payment.aggregate({ where: { paidAt: { gte: start, lt: end } }, _sum: { amount: true } })
      : Promise.resolve({ _sum: { amount: null } }),
    prisma.appointment.groupBy({ by: ['status'], where: appointmentWhere, _count: { _all: true } }),
    prisma.appointment.findMany({
      where: appointmentWhere,
      take: 8,
      orderBy: { scheduledAt: 'asc' },
      include: { patient: { include: { user: true } }, doctor: { include: { user: true, specialty: true } } }
    })
  ])
  const metrics: Record<string, number> = {
    appointmentsToday,
    patients,
    doctors,
    revenueToday: Number(revenue._sum.amount || 0)
  }
  if (role === 'DOCTOR' && doctorId) {
    const [myVisits, myPatients] = await Promise.all([
      prisma.visit.count({ where: { doctorId, visitedAt: { gte: start, lt: end } } }),
      prisma.appointment.findMany({ where: { doctorId }, select: { patientId: true }, distinct: ['patientId'] })
    ])
    metrics.myVisitsToday = myVisits
    metrics.assignedPatients = myPatients.length
  }
  if (role === 'PATIENT' && patientId) {
    const [myVisits, myPrescriptions, upcoming] = await Promise.all([
      prisma.visit.count({ where: { patientId } }),
      prisma.prescription.count({ where: { visit: { patientId } } }),
      prisma.appointment.count({ where: { patientId, scheduledAt: { gte: new Date() }, status: { in: ['BOOKED', 'CHECKED_IN'] } } })
    ])
    metrics.myVisits = myVisits
    metrics.myPrescriptions = myPrescriptions
    metrics.upcomingAppointments = upcoming
  }
  const statusCounts = Object.fromEntries(statuses.map((item) => [item.status, item._count._all]))
  const appointments = appointmentRows.map((item) => ({
    id: item.id,
    patient: item.patient.user.fullName,
    doctor: item.doctor.user.fullName,
    specialty: item.doctor.specialty.name,
    date: item.scheduledAt.toISOString().slice(0, 10),
    time: item.scheduledAt.toISOString().slice(11, 16),
    status: item.status
  }))
  await audit(req, 'VIEW', 'Dashboard')
  res.json({ date: start.toISOString().slice(0, 10), metrics, statusCounts, appointments })
})

app.get('/api/patients', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR'), async (req, res) => {
  const search = String(req.query.search || '')
  let assignedPatientFilter: Prisma.PatientWhereInput = {}
  if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id }, select: { id: true } })
    assignedPatientFilter = { appointments: { some: { doctorId: doctor?.id } } }
  }
  const patients = await prisma.patient.findMany({
    where: {
      ...assignedPatientFilter,
      ...(search ? { OR: [
        { nationalId: { contains: search } },
        { user: { OR: [{ fullName: { contains: search, mode: 'insensitive' } }, { phone: { contains: search } }] } }
      ] } : {})
    },
    include: { user: true, appointments: true, visits: true },
    orderBy: { createdAt: 'desc' }
  })
  await audit(req, 'LIST', 'Patient')
  res.json(patients)
})

app.post('/api/patients', isManagerOrReceptionist, async (req, res) => {
  const schema = z.object({
    fullName: z.string().min(3),
    email: z.string().email(),
    phone: z.string().optional(),
    nationalId: z.string().min(5),
    password: z.string().min(8).optional(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
    dateOfBirth: z.string().optional(),
    address: z.string().optional(),
    medicalHistory: z.string().optional(),
    allergies: z.string().optional(),
    chronicConditions: z.string().optional()
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message || 'بيانات المريض غير صحيحة' })
    return
  }
  const value = parsed.data
  const duplicate = await prisma.user.findUnique({ where: { email: value.email } })
  if (duplicate || await prisma.patient.findUnique({ where: { nationalId: value.nationalId } })) {
    res.status(409).json({ message: 'البريد الإلكتروني أو رقم الهوية مسجل بالفعل' })
    return
  }
  try {
    const patient = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const user = await tx.user.create({
        data: {
          fullName: value.fullName,
          email: value.email,
          username: value.email,
          phone: value.phone,
          role: 'PATIENT',
          passwordHash: await hashPassword(value.password || 'Change@Me123')
        }
      })
      return tx.patient.create({
        data: {
          userId: user.id,
          nationalId: value.nationalId,
          gender: value.gender,
          dateOfBirth: value.dateOfBirth ? new Date(value.dateOfBirth) : undefined,
          address: value.address,
          medicalHistory: value.medicalHistory,
          allergies: value.allergies,
          chronicConditions: value.chronicConditions
        },
        include: { user: true }
      })
    })
    await audit(req, 'CREATE', 'Patient', patient.id)
    res.status(201).json(patient)
  } catch {
    res.status(500).json({ message: 'تعذر إضافة المريض' })
  }
})

app.get('/api/patients/:id', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR', 'PATIENT'), async (req, res) => {
  const patient = await prisma.patient.findUnique({
    where: { id: String(req.params.id) },
    include: { user: true, appointments: { include: { doctor: { include: { user: true } } }, orderBy: { scheduledAt: 'desc' } }, visits: { include: { prescriptions: { include: { items: { include: { drug: true } } } } }, orderBy: { visitedAt: 'desc' } }, invoices: { include: { payments: true, items: true } } }
  })
  if (!patient) {
    res.status(404).json({ message: 'المريض غير موجود' })
    return
  }
  if (req.auth!.role === 'PATIENT') {
    const own = await prisma.patient.findUnique({ where: { userId: req.auth!.id } })
    if (own?.id !== patient.id) {
      res.status(403).json({ message: 'لا يمكنك عرض ملف مريض آخر' })
      return
    }
  }
  if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id }, select: { id: true } })
    const assigned = await prisma.appointment.findFirst({ where: { doctorId: doctor?.id, patientId: patient.id }, select: { id: true } })
    if (!assigned) {
      res.status(403).json({ message: 'لا يمكنك عرض ملف مريض غير مسند إليك' })
      return
    }
  }
  await audit(req, 'VIEW', 'Patient', patient.id)
  res.json(patient)
})

app.patch('/api/patients/:id', isManagerOrReceptionist, async (req, res) => {
  const patient = await prisma.patient.update({
    where: { id: String(req.params.id) },
    data: {
      address: req.body.address,
      medicalHistory: req.body.medicalHistory,
      allergies: req.body.allergies,
      chronicConditions: req.body.chronicConditions,
      gender: req.body.gender,
      dateOfBirth: req.body.dateOfBirth ? new Date(req.body.dateOfBirth) : undefined,
      isActive: req.body.isActive,
      user: req.body.fullName || req.body.phone ? { update: { fullName: req.body.fullName, phone: req.body.phone } } : undefined
    },
    include: { user: true }
  })
  await audit(req, 'UPDATE', 'Patient', patient.id)
  res.json(patient)
})

app.delete('/api/patients/:id', authorize('MANAGER'), async (req, res) => {
  await prisma.patient.update({ where: { id: String(req.params.id) }, data: { isActive: false } })
  await audit(req, 'DEACTIVATE', 'Patient', String(req.params.id))
  res.json({ message: 'تم تعطيل سجل المريض' })
})

app.get('/api/appointments', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR', 'PATIENT'), async (req, res) => {
  const now = new Date()
  let where: Record<string, unknown> = {}
  if (req.auth!.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({ where: { userId: req.auth!.id } })
    where = { patientId: patient?.id }
  } else if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id } })
    where = { doctorId: doctor?.id }
  }
  const appointments = await prisma.appointment.findMany({
    where,
    include: { patient: { include: { user: true } }, doctor: { include: { user: true, specialty: true } } },
    orderBy: { scheduledAt: 'asc' }
  })
  res.json(appointments.map((item) => ({
    id: item.id,
    patient: item.patient.user.fullName,
    doctor: item.doctor.user.fullName,
    specialty: item.doctor.specialty.name,
    date: item.scheduledAt.toISOString().slice(0, 10),
    time: item.scheduledAt.toISOString().slice(11, 16),
    status: item.status
  })))
})

app.post('/api/appointments', authorize('MANAGER', 'RECEPTIONIST', 'PATIENT'), async (req, res) => {
  const schema = z.object({
    patientId: z.string().optional(),
    doctorId: z.string(),
    scheduledAt: z.string().datetime(),
    reason: z.string().optional()
  })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الموعد غير صحيحة' })
    return
  }
  let patientId = parsed.data.patientId
  if (req.auth!.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({ where: { userId: req.auth!.id } })
    patientId = patient?.id
  }
  if (!patientId) {
    res.status(400).json({ message: 'يجب تحديد المريض' })
    return
  }
  const scheduledAt = new Date(parsed.data.scheduledAt)
  if (scheduledAt <= new Date()) {
    res.status(400).json({ message: 'لا يمكن حجز موعد في الماضي' })
    return
  }
  const doctor = await prisma.doctor.findUnique({
    where: { id: parsed.data.doctorId },
    include: { schedules: { where: { isActive: true } } }
  })
  if (!doctor || !doctor.isActive) {
    res.status(404).json({ message: 'الطبيب غير موجود أو غير متاح' })
    return
  }
  const dayStart = new Date(Date.UTC(scheduledAt.getFullYear(), scheduledAt.getMonth(), scheduledAt.getDate()))
  const dayOff = await prisma.doctorDayOff.findUnique({
    where: { doctorId_date: { doctorId: doctor.id, date: dayStart } }
  })
  if (dayOff) {
    res.status(409).json({ message: 'الطبيب في إجازة في هذا اليوم' })
    return
  }
  const time = scheduledAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
  const schedule = doctor.schedules.find((item) => item.dayOfWeek === scheduledAt.getDay() && time >= item.startTime && time < item.endTime)
  const timeMinutes = scheduledAt.getHours() * 60 + scheduledAt.getMinutes()
  const startParts = schedule?.startTime.split(':').map(Number) || []
  const startMinutes = (startParts[0] || 0) * 60 + (startParts[1] || 0)
  if (!schedule || scheduledAt.getSeconds() !== 0 || (timeMinutes - startMinutes) % schedule.slotLength !== 0) {
    res.status(409).json({ message: 'الوقت خارج جدول الطبيب أو لا يطابق مدة الحجز' })
    return
  }
  const activeSlotKey = `${parsed.data.doctorId}:${scheduledAt.toISOString()}`
  try {
    const appointment = await prisma.appointment.create({
      data: {
        patientId,
        doctorId: parsed.data.doctorId,
        bookedById: req.auth!.id,
        scheduledAt,
        reason: parsed.data.reason,
        activeSlotKey
      },
      include: { patient: { include: { user: true } }, doctor: { include: { user: true, specialty: true } } }
    })
    await audit(req, 'CREATE', 'Appointment', appointment.id)
    res.status(201).json(appointment)
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') {
      res.status(409).json({ message: 'الطبيب لديه موعد آخر في هذا التوقيت' })
      return
    }
    res.status(500).json({ message: 'تعذر حجز الموعد' })
  }
})

app.patch('/api/appointments/:id/status', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR'), async (req, res) => {
  const schema = z.object({ status: z.enum(['BOOKED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']) })
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'حالة الموعد غير صحيحة' })
    return
  }
  const existing = await prisma.appointment.findUnique({ where: { id: String(req.params.id) } })
  if (!existing) {
    res.status(404).json({ message: 'الموعد غير موجود' })
    return
  }
  if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id } })
    if (doctor?.id !== existing.doctorId) {
      res.status(403).json({ message: 'لا يمكنك تغيير موعد لطبيب آخر' })
      return
    }
  }
  const appointment = await prisma.appointment.update({
    where: { id: existing.id },
    data: { status: parsed.data.status, activeSlotKey: parsed.data.status === 'CANCELLED' ? null : existing.activeSlotKey }
  })
  await audit(req, 'STATUS_CHANGE', 'Appointment', appointment.id, parsed.data.status)
  res.json(appointment)
})

app.patch('/api/appointments/:id/cancel', authenticate, async (req, res) => {
  const appointment = await prisma.appointment.findUnique({ where: { id: String(req.params.id) }, include: { patient: true } })
  if (!appointment) {
    res.status(404).json({ message: 'الموعد غير موجود' })
    return
  }
  if (!['MANAGER', 'RECEPTIONIST'].includes(req.auth!.role)) {
    if (req.auth!.role !== 'PATIENT' || appointment.patient.userId !== req.auth!.id) {
      res.status(403).json({ message: 'لا يمكنك إلغاء هذا الموعد' })
      return
    }
    if (!['BOOKED', 'CHECKED_IN'].includes(appointment.status) || appointment.scheduledAt <= new Date()) {
      res.status(400).json({ message: 'لا يمكن إلغاء موعد بدأ أو انتهى بالفعل' })
      return
    }
  }
  await prisma.appointment.update({
    where: { id: appointment.id },
    data: { status: 'CANCELLED', activeSlotKey: null }
  })
  await audit(req, 'CANCEL', 'Appointment', appointment.id)
  res.json({ message: 'تم إلغاء الموعد' })
})

app.get('/api/specialties', authenticate, async (_req, res) => {
  res.json(await prisma.specialty.findMany({ where: { isActive: true }, include: { _count: { select: { doctors: true } } }, orderBy: { name: 'asc' } }))
})

app.post('/api/specialties', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({ name: z.string().min(2), description: z.string().optional() }).safeParse(req.body)
  if (!parsed.success) res.status(400).json({ message: 'اسم التخصص مطلوب' })
  else res.status(201).json(await prisma.specialty.create({ data: parsed.data }))
})

app.patch('/api/specialties/:id', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).optional(), description: z.string().optional(), isActive: z.boolean().optional() }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات التخصص غير صحيحة' })
    return
  }
  res.json(await prisma.specialty.update({ where: { id: String(req.params.id) }, data: parsed.data }))
})

app.get('/api/doctors', authenticate, async (_req, res) => {
  res.json(await prisma.doctor.findMany({
    where: { isActive: true },
    include: { user: true, specialty: true, schedules: true, dayOffs: true },
    orderBy: { createdAt: 'desc' }
  }))
})

app.post('/api/doctors', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({
    fullName: z.string().min(3),
    email: z.string().email(),
    phone: z.string().optional(),
    password: z.string().min(8).optional(),
    specialtyId: z.string(),
    licenseNumber: z.string().min(3),
    consultationFee: z.number().nonnegative(),
    bio: z.string().optional()
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الطبيب غير صحيحة' })
    return
  }
  const value = parsed.data
  try {
    const doctor = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const user = await tx.user.create({
        data: { fullName: value.fullName, email: value.email, username: value.email, phone: value.phone, role: 'DOCTOR', passwordHash: await hashPassword(value.password || 'Change@Me123') }
      })
      return tx.doctor.create({
        data: { userId: user.id, specialtyId: value.specialtyId, licenseNumber: value.licenseNumber, consultationFee: value.consultationFee, bio: value.bio },
        include: { user: true, specialty: true }
      }).then(async (doctor) => {
        await tx.service.create({
          data: {
            doctorId: doctor.id,
            specialtyId: doctor.specialtyId,
            name: `كشف — ${doctor.user.fullName}`,
            description: `سعر كشف ${doctor.user.fullName}`,
            price: value.consultationFee
          }
        })
        return doctor
      })
    })
    await audit(req, 'CREATE', 'Doctor', doctor.id)
    res.status(201).json(doctor)
  } catch {
    res.status(409).json({ message: 'البريد الإلكتروني أو رقم الترخيص مسجل بالفعل' })
  }
})

app.patch('/api/doctors/:id', authorize('MANAGER'), async (req, res) => {
  const doctor = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const updated = await tx.doctor.update({
      where: { id: String(req.params.id) },
      data: {
        specialtyId: req.body.specialtyId,
        licenseNumber: req.body.licenseNumber,
        consultationFee: req.body.consultationFee,
        bio: req.body.bio,
        isActive: req.body.isActive,
        user: req.body.fullName || req.body.phone ? {
          update: { fullName: req.body.fullName, phone: req.body.phone }
        } : undefined
      },
      include: { user: true, specialty: true }
    })
    if (req.body.consultationFee !== undefined) {
      await tx.service.updateMany({
        where: { doctorId: updated.id },
        data: {
          price: req.body.consultationFee,
          name: `كشف — ${req.body.fullName || updated.user.fullName}`,
          specialtyId: updated.specialtyId
        }
      })
    }
    return updated
  })
  await audit(req, 'UPDATE', 'Doctor', doctor.id)
  res.json(doctor)
})

app.post('/api/doctors/:id/schedules', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    slotLength: z.number().int().min(10).max(240).default(30)
  }).safeParse(req.body)
  if (!parsed.success || (parsed.success && parsed.data.startTime >= parsed.data.endTime)) {
    res.status(400).json({ message: 'بيانات الجدول غير صحيحة' })
    return
  }
  const schedule = await prisma.doctorSchedule.create({
    data: { doctorId: String(req.params.id), ...parsed.data }
  })
  res.status(201).json(schedule)
})

app.post('/api/doctors/:id/day-offs', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({ date: z.string().date(), reason: z.string().optional() }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'تاريخ الإجازة غير صحيح' })
    return
  }
  const dayOff = await prisma.doctorDayOff.create({
    data: { doctorId: String(req.params.id), date: new Date(`${parsed.data.date}T00:00:00.000Z`), reason: parsed.data.reason }
  })
  res.status(201).json(dayOff)
})

app.get('/api/visits', authorize('MANAGER', 'RECEPTIONIST', 'DOCTOR', 'PATIENT'), async (req, res) => {
  let where: Record<string, unknown> = {}
  if (req.auth!.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({ where: { userId: req.auth!.id } })
    where = { patientId: patient?.id }
  } else if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id } })
    where = { doctorId: doctor?.id }
  }
  const visits = await prisma.visit.findMany({
    where: where as Prisma.VisitWhereInput,
    include: {
      patient: { include: { user: true } },
      doctor: { include: { user: true } },
      prescriptions: { include: { items: { include: { drug: true } } } }
    },
    orderBy: { visitedAt: 'desc' }
  })
  res.json(visits)
})

app.post('/api/visits', authorize('MANAGER', 'DOCTOR'), async (req, res) => {
  const parsed = z.object({
    patientId: z.string(),
    doctorId: z.string().optional(),
    appointmentId: z.string().optional(),
    diagnosis: z.string().min(2),
    notes: z.string().optional()
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الزيارة غير صحيحة' })
    return
  }
  let doctorId = parsed.data.doctorId
  if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id } })
    doctorId = doctor?.id
    const assigned = doctorId ? await prisma.appointment.findFirst({
      where: {
        doctorId,
        patientId: parsed.data.patientId,
        ...(parsed.data.appointmentId ? { id: parsed.data.appointmentId } : {})
      },
      select: { id: true }
    }) : null
    if (!assigned) {
      res.status(403).json({ message: 'يمكن للطبيب تسجيل زيارة لمرضاه المسندين إليه فقط' })
      return
    }
  }
  if (!doctorId) {
    res.status(400).json({ message: 'يجب تحديد الطبيب' })
    return
  }
  const visit = await prisma.visit.create({
    data: {
      patientId: parsed.data.patientId,
      doctorId,
      appointmentId: parsed.data.appointmentId,
      diagnosis: parsed.data.diagnosis,
      notes: parsed.data.notes
    },
    include: { patient: { include: { user: true } }, doctor: { include: { user: true } } }
  })
  await prisma.appointment.updateMany({
    where: { id: parsed.data.appointmentId || '' },
    data: { status: 'COMPLETED' }
  })
  await audit(req, 'CREATE', 'Visit', visit.id)
  res.status(201).json(visit)
})

app.get('/api/drugs', authenticate, async (_req, res) => {
  res.json(await prisma.drug.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }))
})

app.post('/api/drugs', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({ name: z.string().min(2), description: z.string().optional(), unit: z.string().optional() }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'اسم الدواء مطلوب' })
    return
  }
  res.status(201).json(await prisma.drug.create({ data: parsed.data }))
})

app.post('/api/prescriptions', authorize('MANAGER', 'DOCTOR'), async (req, res) => {
  const parsed = z.object({
    visitId: z.string(),
    notes: z.string().optional(),
    items: z.array(z.object({
      drugId: z.string(),
      dosage: z.string(),
      frequency: z.string(),
      duration: z.string(),
      instructions: z.string().optional()
    })).min(1)
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الوصفة غير صحيحة' })
    return
  }
  if (req.auth!.role === 'DOCTOR') {
    const doctor = await prisma.doctor.findUnique({ where: { userId: req.auth!.id }, select: { id: true } })
    const visit = await prisma.visit.findFirst({
      where: { id: parsed.data.visitId, doctorId: doctor?.id },
      select: { id: true }
    })
    if (!visit) {
      res.status(403).json({ message: 'لا يمكنك إضافة وصفة لزيارة غير مسندة إليك' })
      return
    }
  }
  const prescription = await prisma.prescription.create({
    data: {
      visitId: parsed.data.visitId,
      notes: parsed.data.notes,
      items: { create: parsed.data.items }
    },
    include: { items: { include: { drug: true } } }
  })
  await audit(req, 'CREATE', 'Prescription', prescription.id)
  res.status(201).json(prescription)
})

app.get('/api/invoices', authorize('MANAGER', 'RECEPTIONIST', 'PATIENT'), async (req, res) => {
  let where: Record<string, unknown> = {}
  if (req.auth!.role === 'PATIENT') {
    const patient = await prisma.patient.findUnique({ where: { userId: req.auth!.id } })
    where = { patientId: patient?.id }
  }
  res.json(await prisma.invoice.findMany({
    where: where as Prisma.InvoiceWhereInput,
    include: { patient: { include: { user: true } }, items: { include: { service: true } }, payments: true },
    orderBy: { createdAt: 'desc' }
  }))
})

app.get('/api/services', authenticate, async (_req, res) => {
  res.json(await prisma.service.findMany({
    where: { isActive: true },
    include: { specialty: true, doctor: { include: { user: { select: { fullName: true } } } } },
    orderBy: { name: 'asc' }
  }))
})

app.post('/api/services', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({ name: z.string().min(2), description: z.string().optional(), price: z.number().nonnegative(), specialtyId: z.string().optional() }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الخدمة غير صحيحة' })
    return
  }
  res.status(201).json(await prisma.service.create({ data: { ...parsed.data, price: parsed.data.price } }))
})

app.post('/api/invoices', authorize('MANAGER', 'RECEPTIONIST'), async (req, res) => {
  const parsed = z.object({
    patientId: z.string(),
    visitId: z.string().optional(),
    discountAmount: z.number().nonnegative().optional(),
    items: z.array(z.object({ serviceId: z.string(), quantity: z.number().int().positive().default(1) })).min(1)
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الفاتورة غير صحيحة' })
    return
  }
  if ((parsed.data.discountAmount || 0) > 0 && req.auth!.role !== 'MANAGER') {
    res.status(403).json({ message: 'الخصم يحتاج موافقة مدير النظام' })
    return
  }
  const invoice = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const services = await tx.service.findMany({ where: { id: { in: parsed.data.items.map((item) => item.serviceId) } } })
    const serviceMap = new Map(services.map((service) => [service.id, service]))
    const items = parsed.data.items.map((item) => {
      const service = serviceMap.get(item.serviceId)
      if (!service) throw new Error('SERVICE_NOT_FOUND')
      const unitPrice = Number(service.price)
      return { serviceId: item.serviceId, quantity: item.quantity, unitPrice, lineTotal: unitPrice * item.quantity }
    })
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0)
    const discountAmount = parsed.data.discountAmount || 0
    const total = Math.max(0, subtotal - discountAmount)
    return tx.invoice.create({
      data: {
        invoiceNumber: `INV-${Date.now()}`,
        patientId: parsed.data.patientId,
        visitId: parsed.data.visitId,
        discountAmount,
        discountApprovedById: discountAmount > 0 ? req.auth!.id : undefined,
        subtotal,
        total,
        items: { create: items }
      },
      include: { items: true, patient: { include: { user: true } } }
    })
  })
  await audit(req, 'CREATE', 'Invoice', invoice.id)
  res.status(201).json(invoice)
})

app.post('/api/payments', authorize('MANAGER', 'RECEPTIONIST'), async (req, res) => {
  const parsed = z.object({
    invoiceId: z.string(),
    amount: z.number().positive(),
    method: z.enum(['CASH', 'CARD']),
    reference: z.string().optional()
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات الدفع غير صحيحة' })
    return
  }
  const payment = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const invoice = await tx.invoice.findUnique({ where: { id: parsed.data.invoiceId }, include: { payments: true } })
    if (!invoice) throw new Error('INVOICE_NOT_FOUND')
    const paid = invoice.payments.reduce((sum, item) => sum + Number(item.amount), 0)
    if (paid + parsed.data.amount > Number(invoice.total) + 0.001) throw new Error('PAYMENT_TOO_HIGH')
    const created = await tx.payment.create({
      data: {
        invoiceId: invoice.id,
        receivedById: req.auth!.id,
        amount: parsed.data.amount,
        method: parsed.data.method,
        reference: parsed.data.reference
      }
    })
    const newPaid = paid + parsed.data.amount
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { status: newPaid >= Number(invoice.total) ? 'PAID' : 'PARTIAL' }
    })
    return created
  }).catch((error: Error) => error)
  if (payment instanceof Error) {
    const message = payment.message === 'PAYMENT_TOO_HIGH' ? 'المبلغ يتجاوز إجمالي الفاتورة' : 'الفاتورة غير موجودة'
    res.status(payment.message === 'PAYMENT_TOO_HIGH' ? 400 : 404).json({ message })
    return
  }
  await audit(req, 'CREATE', 'Payment', payment.id)
  res.status(201).json(payment)
})

app.get('/api/users', authorize('MANAGER'), async (_req, res) => {
  res.json(await prisma.user.findMany({
    select: { id: true, fullName: true, email: true, username: true, role: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' }
  }))
})

app.post('/api/users', authorize('MANAGER'), async (req, res) => {
  const parsed = z.object({
    fullName: z.string().min(3),
    email: z.string().email(),
    password: z.string().min(8),
    role: z.enum(['MANAGER', 'RECEPTIONIST']),
    phone: z.string().optional()
  }).safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'بيانات المستخدم غير صحيحة' })
    return
  }
  try {
    const user = await prisma.user.create({
      data: {
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        username: parsed.data.email,
        phone: parsed.data.phone,
        role: parsed.data.role,
        passwordHash: await hashPassword(parsed.data.password)
      },
      select: { id: true, fullName: true, email: true, username: true, role: true, phone: true, isActive: true }
    })
    await audit(req, 'CREATE', 'User', user.id)
    res.status(201).json(user)
  } catch {
    res.status(409).json({ message: 'البريد الإلكتروني مستخدم بالفعل' })
  }
})

app.patch('/api/users/:id', authorize('MANAGER'), async (req, res) => {
  if (String(req.params.id) === req.auth!.id && req.body.isActive === false) {
    res.status(400).json({ message: 'لا يمكنك تعطيل حسابك أثناء تسجيل الدخول' })
    return
  }
  const user = await prisma.user.update({
    where: { id: String(req.params.id) },
    data: {
      fullName: req.body.fullName,
      phone: req.body.phone,
      role: req.body.role,
      isActive: req.body.isActive
    },
    select: { id: true, fullName: true, email: true, username: true, role: true, phone: true, isActive: true }
  })
  await audit(req, 'UPDATE', 'User', user.id)
  res.json(user)
})

app.get('/api/reports', authorize('MANAGER', 'RECEPTIONIST'), async (req, res) => {
  const now = new Date()
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(now.getFullYear(), now.getMonth(), 1)
  const to = req.query.to ? new Date(String(req.query.to)) : now
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    res.status(400).json({ message: 'نطاق التاريخ غير صحيح' })
    return
  }
  const [appointmentCount, visitCount, invoiceCount, paymentSum, paymentByMethod, appointmentsByStatus, outstandingInvoices] = await Promise.all([
    prisma.appointment.count({ where: { scheduledAt: { gte: from, lte: to } } }),
    prisma.visit.count({ where: { visitedAt: { gte: from, lte: to } } }),
    prisma.invoice.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.payment.aggregate({ where: { paidAt: { gte: from, lte: to } }, _sum: { amount: true } }),
    prisma.payment.groupBy({ by: ['method'], where: { paidAt: { gte: from, lte: to } }, _sum: { amount: true } }),
    prisma.appointment.groupBy({ by: ['status'], where: { scheduledAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.invoice.findMany({ where: { status: { in: ['UNPAID', 'PARTIAL'] } }, include: { payments: { select: { amount: true } } } })
  ])
  const outstandingAmount = outstandingInvoices.reduce((total, invoice) => {
    const paid = invoice.payments.reduce((sum, payment) => sum + Number(payment.amount), 0)
    return total + Math.max(0, Number(invoice.total) - paid)
  }, 0)
  res.json({
    from: from.toISOString(),
    to: to.toISOString(),
    appointmentCount,
    visitCount,
    invoiceCount,
    totalPayments: Number(paymentSum._sum.amount || 0),
    outstandingAmount,
    paymentByMethod: paymentByMethod.map((item) => ({ method: item.method, amount: Number(item._sum.amount || 0) })),
    appointmentsByStatus: appointmentsByStatus.map((item) => ({ status: item.status, count: item._count._all }))
  })
})

app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
  if ((error as { code?: string }).code?.startsWith('P')) {
    res.status(400).json({ message: 'تعذر تنفيذ العملية بسبب بيانات مرتبطة بقاعدة البيانات' })
    return
  }
  res.status(500).json({ message: 'حدث خطأ داخلي في الخادم' })
})

const port = Number(process.env.PORT || 4000)
app.listen(port, () => console.log(`Shifaa API listening on http://localhost:${port}`))
