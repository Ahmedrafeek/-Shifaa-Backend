import { PrismaClient, AppointmentStatus, Gender, Role } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

const patients = [
  { name: '\u0623\u062d\u0645\u062f \u0645\u062d\u0645\u0648\u062f \u0627\u0644\u0633\u064a\u062f', gender: Gender.MALE, age: 34, phone: '01000000001', address: '\u0627\u0644\u0642\u0627\u0647\u0631\u0629', history: '\u062d\u0633\u0627\u0633\u064a\u0629 \u0627\u0644\u0623\u0646\u0641 \u0641\u064a \u0641\u0635\u0644 \u0627\u0644\u0631\u0628\u064a\u0639', allergy: '\u0627\u0644\u0628\u0646\u0633\u0644\u064a\u0646', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0645\u0631\u064a\u0645 \u062d\u0633\u0646 \u0639\u0644\u064a', gender: Gender.FEMALE, age: 28, phone: '01000000002', address: '\u0627\u0644\u062c\u064a\u0632\u0629', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0645\u062d\u0645\u0648\u062f \u0639\u0645\u0631 \u0625\u0628\u0631\u0627\u0647\u064a\u0645', gender: Gender.MALE, age: 51, phone: '01000000003', address: '\u0634\u0628\u0631\u0627', history: '\u064a\u062a\u0627\u0628\u0639 \u0645\u0633\u062a\u0648\u0649 \u0636\u063a\u0637 \u0627\u0644\u062f\u0645', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0627\u0631\u062a\u0641\u0627\u0639 \u0636\u063a\u0637 \u0627\u0644\u062f\u0645' },
  { name: '\u0646\u0648\u0631\u0627 \u0645\u062d\u0645\u062f \u0639\u0628\u062f\u0627\u0644\u0644\u0647', gender: Gender.FEMALE, age: 42, phone: '01000000004', address: '\u0645\u062f\u064a\u0646\u0629 \u0646\u0635\u0631', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0627\u0644\u0631\u0628\u064a\u0639\u0627\u062a', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u064a\u0648\u0633\u0641 \u0645\u0635\u0637\u0641\u0649 \u062d\u0633\u064a\u0646', gender: Gender.MALE, age: 16, phone: '01000000005', address: '\u062d\u0644\u0648\u0627\u0646', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0644\u064a\u0644\u0649 \u0625\u0628\u0631\u0627\u0647\u064a\u0645 \u062e\u0627\u0644\u062f', gender: Gender.FEMALE, age: 63, phone: '01000000006', address: '\u0627\u0644\u0645\u0639\u0627\u062f\u064a', history: '\u0645\u062a\u0627\u0628\u0639\u0629 \u062f\u0648\u0631\u064a\u0629', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0633\u0643\u0631 \u0646\u0648\u0639 \u062b\u0627\u0646\u064a' },
  { name: '\u0643\u0631\u064a\u0645 \u0627\u0644\u0634\u0627\u0630\u0644\u064a', gender: Gender.MALE, age: 37, phone: '01000000007', address: '\u0627\u0644\u0645\u0647\u0646\u062f\u0633\u064a\u0646', history: '\u0622\u0644\u0627\u0645 \u0645\u062a\u0642\u0637\u0639\u0629 \u0641\u064a \u0627\u0644\u0638\u0647\u0631', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u062f\u0639\u0627\u0621 \u0633\u0627\u0645\u064a \u0645\u062d\u0645\u062f', gender: Gender.FEMALE, age: 31, phone: '01000000008', address: '\u0627\u0644\u0645\u0642\u0637\u0645', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0627\u0644\u0644\u0627\u0643\u062a\u0648\u0632', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0639\u0645\u0631 \u0647\u0627\u0646\u064a \u0639\u0628\u062f\u0627\u0644\u062d\u0645\u064a\u062f', gender: Gender.MALE, age: 45, phone: '01000000009', address: '\u0639\u064a\u0646 \u0634\u0645\u0633', history: '\u0645\u0631\u0627\u062c\u0639\u0629 \u0644\u0644\u0642\u0644\u0628', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0627\u0631\u062a\u0641\u0627\u0639 \u0643\u0648\u0644\u064a\u0633\u062a\u0631\u0648\u0644' },
  { name: '\u0633\u0627\u0631\u0629 \u0645\u062d\u0645\u062f \u0631\u0636\u0627', gender: Gender.FEMALE, age: 24, phone: '01000000010', address: '\u0627\u0644\u0639\u0628\u0648\u0631', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0637\u0627\u0631\u0642 \u0645\u062d\u0645\u0648\u062f \u0641\u0648\u0632\u064a', gender: Gender.MALE, age: 58, phone: '01000000011', address: '\u0627\u0644\u0647\u0631\u0645', history: '\u0645\u0631\u0627\u062c\u0639\u0629 \u0628\u0633\u0628\u0628 \u062d\u0631\u0642\u0629 \u0627\u0644\u0645\u0639\u062f\u0629', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0647\u062f\u064a\u0631 \u0639\u0627\u062f\u0644 \u0634\u0643\u0631\u064a', gender: Gender.FEMALE, age: 39, phone: '01000000012', address: '\u0627\u0644\u062f\u0642\u064a', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0627\u0644\u0623\u0633\u0628\u0631\u064a\u0646', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0645\u0627\u0632\u0646 \u0623\u062d\u0645\u062f \u0627\u0644\u0633\u064a\u062f', gender: Gender.MALE, age: 12, phone: '01000000013', address: '\u0628\u0646\u0647\u0627', history: '\u0645\u062a\u0627\u0628\u0639\u0629 \u0646\u0645\u0648', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u062d\u0633\u0627\u0633\u064a\u0629 \u0635\u062f\u0631' },
  { name: '\u0645\u0646\u0629 \u0627\u0644\u0644\u0647 \u062e\u0627\u0644\u062f', gender: Gender.FEMALE, age: 47, phone: '01000000014', address: '\u0627\u0644\u0632\u0645\u0627\u0644\u0643', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u062e\u0645\u0648\u0644 \u0628\u0633\u064a\u0637 \u0641\u064a \u0627\u0644\u063a\u062f\u0629' },
  { name: '\u0634\u0631\u064a\u0641 \u0646\u0628\u064a\u0644 \u062d\u0633\u0646', gender: Gender.MALE, age: 29, phone: '01000000015', address: '\u0627\u0644\u0645\u0631\u062c', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0625\u064a\u0645\u0627\u0646 \u0641\u062a\u062d\u064a \u0639\u0628\u062f\u0627\u0644\u0631\u062d\u0645\u0646', gender: Gender.FEMALE, age: 54, phone: '01000000016', address: '\u0627\u0644\u0634\u0631\u0648\u0642', history: '\u0645\u062a\u0627\u0628\u0639\u0629 \u062f\u0648\u0631\u064a\u0629', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0627\u0644\u062a\u0647\u0627\u0628 \u0645\u0641\u0627\u0635\u0644' },
  { name: '\u062d\u0633\u0627\u0645 \u0639\u0644\u064a \u0645\u0635\u0637\u0641\u0649', gender: Gender.MALE, age: 41, phone: '01000000017', address: '\u0627\u0644\u0641\u064a\u0648\u0645', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0631\u0646\u0627 \u062c\u0645\u0627\u0644 \u0627\u0644\u062f\u064a\u0646', gender: Gender.FEMALE, age: 35, phone: '01000000018', address: '\u0627\u0644\u0641\u0633\u0637\u0627\u0637', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0627\u0644\u0645\u0643\u0633\u0631\u0627\u062a', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' },
  { name: '\u0641\u0627\u062f\u064a \u0633\u0645\u064a\u0631 \u0639\u0648\u0636', gender: Gender.MALE, age: 67, phone: '01000000019', address: '\u0627\u0644\u0645\u0637\u0631\u064a\u0629', history: '\u0645\u062a\u0627\u0628\u0639\u0629 \u0644\u0644\u0642\u0644\u0628', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0633\u0643\u0631 \u0646\u0648\u0639 \u062b\u0627\u0646\u064a' },
  { name: '\u0633\u0645\u064a\u0631\u0629 \u0645\u062d\u0645\u062f \u0639\u0628\u062f\u0627\u0644\u0644\u0647', gender: Gender.FEMALE, age: 22, phone: '01000000020', address: '\u0627\u0644\u0625\u0633\u0643\u0646\u062f\u0631\u064a\u0629', history: '\u0644\u0627 \u064a\u0648\u062c\u062f', allergy: '\u0644\u0627 \u064a\u0648\u062c\u062f', condition: '\u0644\u0627 \u064a\u0648\u062c\u062f' }
]

const reasons = [
  '\u0645\u062a\u0627\u0628\u0639\u0629 \u062f\u0648\u0631\u064a\u0629',
  '\u0641\u062d\u0635 \u0639\u0627\u0645',
  '\u0645\u0631\u0627\u062c\u0639\u0629 \u0627\u0644\u0623\u0639\u0631\u0627\u0636',
  '\u0627\u0633\u062a\u0634\u0627\u0631\u0629 \u0637\u0628\u064a\u0629',
  '\u0645\u062a\u0627\u0628\u0639\u0629 \u0627\u0644\u0639\u0644\u0627\u062c'
]
const diagnoses = [
  '\u0641\u062d\u0635 \u062f\u0648\u0631\u064a \u0637\u0628\u064a\u0639\u064a',
  '\u062d\u0633\u0627\u0633\u064a\u0629 \u0645\u0648\u0633\u0645\u064a\u0629',
  '\u0627\u0631\u062a\u0641\u0627\u0639 \u0628\u0633\u064a\u0637 \u0641\u064a \u0636\u063a\u0637 \u0627\u0644\u062f\u0645',
  '\u0625\u062c\u0647\u0627\u062f \u0639\u0636\u0644\u064a',
  '\u0645\u062a\u0627\u0628\u0639\u0629 \u0635\u062d\u064a\u0629 \u0639\u0627\u0645\u0629'
]

async function main() {
  const doctors = await prisma.doctor.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' } })
  if (!doctors.length) throw new Error('Run the main seed first so demo appointments have doctors.')

  const passwordHash = await bcrypt.hash('Demo@123', 10)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const statusByIndex = [
    AppointmentStatus.BOOKED,
    AppointmentStatus.CHECKED_IN,
    AppointmentStatus.COMPLETED,
    AppointmentStatus.CANCELLED,
    AppointmentStatus.NO_SHOW
  ]

  for (const [index, sample] of patients.entries()) {
    const number = String(index + 1).padStart(2, '0')
    const email = `demo.patient.${number}@shifaa.local`
    const user = await prisma.user.upsert({
      where: { email },
      update: { fullName: sample.name, phone: sample.phone, isActive: true },
      create: {
        email,
        username: `demopatient${number}`,
        fullName: sample.name,
        phone: sample.phone,
        role: Role.PATIENT,
        passwordHash
      }
    })
    const birthDate = new Date(today)
    birthDate.setFullYear(birthDate.getFullYear() - sample.age)
    const patient = await prisma.patient.upsert({
      where: { userId: user.id },
      update: {
        gender: sample.gender,
        dateOfBirth: birthDate,
        address: sample.address,
        medicalHistory: sample.history,
        allergies: sample.allergy,
        chronicConditions: sample.condition,
        isActive: true
      },
      create: {
        userId: user.id,
        nationalId: `DEMO100000${number}`,
        gender: sample.gender,
        dateOfBirth: birthDate,
        address: sample.address,
        medicalHistory: sample.history,
        allergies: sample.allergy,
        chronicConditions: sample.condition
      }
    })

    const status = statusByIndex[index % statusByIndex.length]!
    const dayOffset = status === AppointmentStatus.BOOKED || status === AppointmentStatus.CANCELLED
      ? 1 + (index % 5)
      : status === AppointmentStatus.CHECKED_IN ? 0
        : status === AppointmentStatus.COMPLETED ? -1 : -2
    const scheduledAt = new Date(today)
    scheduledAt.setDate(scheduledAt.getDate() + dayOffset)
    scheduledAt.setHours(9 + Math.floor(index / 3), (index % 3) * 20, 0, 0)
    if (status === AppointmentStatus.CHECKED_IN) scheduledAt.setHours(9 + Math.floor(index / 3), 0, 0, 0)

    const marker = `DEMO-APPOINTMENT-${number}`
    const existingAppointment = await prisma.appointment.findFirst({ where: { patientId: patient.id, notes: marker } })
    const appointment = existingAppointment
      ? await prisma.appointment.update({
          where: { id: existingAppointment.id },
          data: { doctorId: doctors[index % doctors.length]!.id, scheduledAt, status, reason: reasons[index % reasons.length] }
        })
      : await prisma.appointment.create({
          data: {
            patientId: patient.id,
            doctorId: doctors[index % doctors.length]!.id,
            scheduledAt,
            status,
            reason: reasons[index % reasons.length],
            notes: marker
          }
        })

    if (status === AppointmentStatus.COMPLETED) {
      await prisma.visit.upsert({
        where: { appointmentId: appointment.id },
        update: { diagnosis: diagnoses[index % diagnoses.length] },
        create: {
          patientId: patient.id,
          doctorId: appointment.doctorId,
          appointmentId: appointment.id,
          diagnosis: diagnoses[index % diagnoses.length]
        }
      })
    }
  }

  console.log(`Demo seed complete: ${patients.length} patients, appointments, and completed visit samples.`)
}

main().finally(() => prisma.$disconnect())
