DO $$
BEGIN
    LOCK TABLE "SavedItem" IN ACCESS EXCLUSIVE MODE;

    IF EXISTS (SELECT 1 FROM "SavedItem" WHERE "itemType" <> 'listing') THEN
        RAISE EXCEPTION 'SavedItem contains non-listing types; investigate before migration';
    END IF;

    ALTER TABLE "SavedItem"
        ADD CONSTRAINT "SavedItem_itemType_listing_check" CHECK ("itemType" = 'listing');

    CREATE TABLE "SavedRoommate" (
        "id" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "roommateId" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "SavedRoommate_pkey" PRIMARY KEY ("id")
    );

    CREATE UNIQUE INDEX "SavedRoommate_userId_roommateId_key" ON "SavedRoommate"("userId", "roommateId");
    CREATE INDEX "SavedRoommate_userId_idx" ON "SavedRoommate"("userId");
    CREATE INDEX "SavedRoommate_roommateId_idx" ON "SavedRoommate"("roommateId");

    ALTER TABLE "SavedRoommate" ADD CONSTRAINT "SavedRoommate_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    ALTER TABLE "SavedRoommate" ADD CONSTRAINT "SavedRoommate_roommateId_fkey"
        FOREIGN KEY ("roommateId") REFERENCES "RoommateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
END $$;
