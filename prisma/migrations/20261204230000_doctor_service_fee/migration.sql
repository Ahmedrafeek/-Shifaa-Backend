ALTER TABLE "Service" ADD COLUMN "doctorId" TEXT;

CREATE UNIQUE INDEX "Service_doctorId_key" ON "Service"("doctorId");

ALTER TABLE "Service"
ADD CONSTRAINT "Service_doctorId_fkey"
FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
