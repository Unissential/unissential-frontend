# Image uploads and storage

## What is implemented

- Verified, database-session-authenticated uploads at `POST /api/uploads/:purpose` for `avatar`, `listing`, and `marketplace`. The endpoint accepts one JPEG, PNG, or WebP image per request, capped at 5 MiB.
- Sharp verifies and decodes the image, rejects MIME/signature mismatches and animated/multi-page files, applies EXIF orientation, strips metadata, and re-encodes to WebP. Output dimensions are capped at 512 px for avatars, 1,600 px for marketplace products, and 1,920 px for listings; input decoding is limited to 16 megapixels.
- New files receive random UUID keys and an `ImageAsset` record. The upload response uses `/api/uploads/images/<uuid>`. A Next.js rewrite proxies that image path to the configured Express API, so existing UI image consumers continue to work.
- `GET /api/uploads/images/:id` serves only published resource images publicly. Unattached upload previews require the owning authenticated session. `DELETE /api/uploads/images/:id` only removes an unattached image owned by the caller.
- Listing, marketplace, and avatar updates associate references to their owner and resource transactionally. Existing HTTP(S) image URLs remain accepted and are not rewritten. Roommate profiles use the user's avatar.
- `DELETE /api/auth/account` removes the authenticated user's account and sessions, then removes all of that user's recorded local/S3 image objects after the database transaction commits.
- Upload processing is limited to three concurrent requests per backend process, with a 30-request/15-minute rate limit per source IP. Expired unattached uploads are cleaned up when that owner performs a later valid upload.

The image table uses a real user foreign key. Its `resourceType`/`resourceId` pair is intentionally polymorphic, so PostgreSQL cannot enforce a foreign key to all three possible resource tables. Application transactions validate the target resource and ownership before association. Cleanup of external storage objects is best-effort and logged if the storage provider is unavailable.

## Local development

Use the protected backend environment file for machine-specific configuration. Do not put credentials or local paths in this repository.

```text
IMAGE_STORAGE_PROVIDER=local
LOCAL_STORAGE_PATH=<absolute path outside the repository and web root>
```

On Windows, the default is `%LOCALAPPDATA%\\Unissential\\uploads`; elsewhere it is under the user's local data directory. An explicitly configured path must be absolute, and its canonical path is checked to prevent a symlink from placing storage inside the application directory. Local objects are written with owner-only file permissions where the platform supports them and are served through the API, never as static files.

The frontend must use `NEXT_PUBLIC_API_URL` for the Express API base URL. The Next.js image rewrite forwards `/api/uploads/images/:id` to that API. Keep the public API origin and the browser's normal session-cookie configuration aligned.

## Database migration gate

The additive migration is `prisma/migrations/20261207000000_secure_image_storage/migration.sql`. It adds `ImageAsset`, its user foreign key, validation constraints, and indexes. It does not modify existing image arrays or historical migrations. After explicit approval, it was deployed to the isolated recovered local development database at `127.0.0.1:55436`; the migration history, constraints, indexes, and Prisma schema were verified there. Other databases require their own explicit approval and `prisma migrate deploy` verification before enabling uploads.

## S3 deployment preparation

Production startup requires `IMAGE_STORAGE_PROVIDER=s3`, a valid `AWS_REGION`, and a dedicated `AWS_S3_BUCKET`. The S3 adapter uses the AWS SDK's default credential chain (prefer an IAM workload role; do not configure static keys), sends no public ACL, sets `image/webp`, and requests SSE-S3 encryption. S3 objects are read through the authenticated application API rather than exposed through a public bucket URL.

Before production, configure a private bucket with Block Public Access, TLS-only access, default encryption, appropriate lifecycle/backup retention, and a least-privilege application role limited to that bucket's object operations. Production does not permit the local storage provider. Local image objects are not automatically copied to S3: migrate any desired development data and its metadata deliberately before changing providers. No AWS resources have been provisioned and no S3 calls have been made by this implementation.

### Illustrative S3 Standard estimate

For orientation only, using the published US East (N. Virginia) S3 Standard list rates of about $0.023 per GB-month for the first 50 TB, $0.0004 per 1,000 GET requests, and $0.005 per 1,000 PUT requests:

| Monthly usage assumption | Approximate charge |
| ------------------------ | -----------------: |
| 10 GB average stored     |              $0.23 |
| 100,000 GET requests     |              $0.04 |
| 10,000 PUT requests      |              $0.05 |
| **Subtotal**             |    **$0.32/month** |

This excludes internet data transfer, request types not listed, taxes, support, and any services outside S3. Actual prices vary by Region and usage; verify them in the [AWS S3 pricing page](https://aws.amazon.com/s3/pricing/) and [AWS Pricing Calculator](https://calculator.aws/) before deployment. This estimate is not an approval to provision AWS resources.

## Known boundaries

- Existing remote image URLs remain supported for compatibility; they do not receive server-side validation or transformation.
- No thumbnail variants, CDN, direct-to-S3 presigned uploads, scheduled orphan sweeper, or automatic local-to-S3 migration are implemented.
- S3 behavior is implemented but has not been exercised against AWS. Do not claim production S3 readiness until IAM, bucket policy, encryption, deployment configuration, and a cost review are validated without exposing credentials.
