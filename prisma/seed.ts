import { PrismaClient, Role, Gender, AppointmentStatus, PaymentMethod, InvoiceStatus } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
  const passwordHash = await bcrypt.hash('Admin@123', 12)
  const manager = await prisma.user.upsert({
    where: { email: 'manager@shifaa.local' },
    update: {},
    create: { email: 'manager@shifaa.local', username: 'manager', fullName: 'محمد العلي', phone: '0500000001', role: Role.MANAGER, passwordHash }
  })

  const specialties = await Promise.all([
    prisma.specialty.upsert({ where: { name: 'الجلدية' }, update: {}, create: { name: 'الجلدية', description: 'طب الجلدية والتجميل' } }),
    prisma.specialty.upsert({ where: { name: 'القلب' }, update: {}, create: { name: 'القلب', description: 'أمراض القلب والأوعية' } }),
    prisma.specialty.upsert({ where: { name: 'الأطفال' }, update: {}, create: { name: 'الأطفال', description: 'طب الأطفال' } })
  ])

  for (const [index, specialty] of specialties.entries()) {
    const email = `doctor${index + 1}@shifaa.local`
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, username: `doctor${index + 1}`, fullName: ['د. ليلى محمد', 'د. أحمد حسن', 'د. سامي جمال'][index], role: Role.DOCTOR, passwordHash }
    })
    const doctor = await prisma.doctor.upsert({
      where: { userId: user.id },
      update: {},
      create: { userId: user.id, specialtyId: specialty.id, licenseNumber: `LIC-100${index + 1}`, consultationFee: '300.00' }
    })
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
      await prisma.doctorSchedule.upsert({
        where: { doctorId_dayOfWeek_startTime: { doctorId: doctor.id, dayOfWeek, startTime: '09:00' } },
        update: {},
        create: { doctorId: doctor.id, dayOfWeek, startTime: '09:00', endTime: '17:00', slotLength: 30 }
      })
    }
    await prisma.service.upsert({
      where: { doctorId: doctor.id },
      update: { price: doctor.consultationFee },
      create: {
        doctorId: doctor.id,
        specialtyId: specialty.id,
        name: `كشف — ${user.fullName}`,
        description: `سعر كشف ${user.fullName}`,
        price: doctor.consultationFee
      }
    })
  }

  const patientUser = await prisma.user.upsert({
    where: { email: 'patient@shifaa.local' },
    update: {},
    create: { email: 'patient@shifaa.local', username: 'patient', fullName: 'سارة أحمد', role: Role.PATIENT, passwordHash }
  })
  await prisma.patient.upsert({
    where: { userId: patientUser.id },
    update: {},
    create: { userId: patientUser.id, nationalId: '1000000001', gender: Gender.FEMALE, medicalHistory: 'لا يوجد', allergies: 'لا يوجد', chronicConditions: 'لا يوجد' }
  })

  await prisma.user.upsert({
    where: { email: 'reception@shifaa.local' },
    update: {},
    create: { email: 'reception@shifaa.local', username: 'reception', fullName: 'موظف الاستقبال', role: Role.RECEPTIONIST, passwordHash }
  })

  for (const drug of [
    { name: 'باراسيتامول', unit: 'أقراص' },
    { name: 'أموكسيسيلين', unit: 'كبسولات' },
    { name: 'إيبوبروفين', unit: 'أقراص' }
  ]) {
    await prisma.drug.upsert({
      where: { name: drug.name },
      update: {},
      create: drug
    })
  }

  console.log(`Seed complete. Manager ID: ${manager.id}`)
}

main().finally(() => prisma.$disconnect())
