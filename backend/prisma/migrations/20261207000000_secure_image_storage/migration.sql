CREATE TABLE "ImageAsset" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "resourceType" TEXT,
    "resourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImageAsset_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ImageAsset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImageAsset_purpose_check" CHECK ("purpose" IN ('avatar', 'listing', 'marketplace')),
    CONSTRAINT "ImageAsset_provider_check" CHECK ("provider" IN ('local', 's3')),
    CONSTRAINT "ImageAsset_resource_check" CHECK (
        ("resourceType" IS NULL AND "resourceId" IS NULL) OR
        ("resourceId" IS NOT NULL AND (
            ("purpose" = 'avatar' AND "resourceType" = 'user') OR
            ("purpose" = 'listing' AND "resourceType" = 'listing') OR
            ("purpose" = 'marketplace' AND "resourceType" = 'marketplace')
        ))
    ),
    CONSTRAINT "ImageAsset_metadata_check" CHECK (
        "contentType" = 'image/webp' AND "size" > 0 AND "size" <= 5242880 AND
        "width" > 0 AND "width" <= 1920 AND "height" > 0 AND "height" <= 1920
    )
);

CREATE UNIQUE INDEX "ImageAsset_objectKey_key" ON "ImageAsset"("objectKey");
CREATE INDEX "ImageAsset_ownerId_purpose_idx" ON "ImageAsset"("ownerId", "purpose");
CREATE INDEX "ImageAsset_resourceType_resourceId_idx" ON "ImageAsset"("resourceType", "resourceId");
