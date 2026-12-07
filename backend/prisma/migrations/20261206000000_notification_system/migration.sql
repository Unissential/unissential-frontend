ALTER TABLE "Notification"
ADD COLUMN "eventKey" TEXT,
ADD COLUMN "href" TEXT;

CREATE TABLE "NotificationPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messages" BOOLEAN NOT NULL DEFAULT true,
    "tours" BOOLEAN NOT NULL DEFAULT true,
    "listings" BOOLEAN NOT NULL DEFAULT true,
    "roommates" BOOLEAN NOT NULL DEFAULT true,
    "products" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationPreference_userId_key"
ON "NotificationPreference"("userId");

CREATE UNIQUE INDEX "Notification_eventKey_key"
ON "Notification"("eventKey");

CREATE INDEX "Notification_userId_createdAt_idx"
ON "Notification"("userId", "createdAt");

ALTER TABLE "NotificationPreference"
ADD CONSTRAINT "NotificationPreference_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE
ON UPDATE CASCADE;
