-- AlterTable
ALTER TABLE "DriverQueueAvailability" ADD COLUMN     "bairros" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dobras" TEXT[] DEFAULT ARRAY[]::TEXT[];
