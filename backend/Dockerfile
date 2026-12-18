# Backend Dockerfile for Express.js with TypeScript
# Production-grade multi-stage build

FROM node:24.24.0-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
RUN npm ci
COPY . .
# Generate Prisma client
RUN npx prisma generate
# Build TypeScript
RUN npm run build

FROM builder AS migrator
RUN addgroup --gid 1001 --system nodejs && adduser --system --uid 1001 nodejs
ENV NODE_ENV=production
ENTRYPOINT ["node", "scripts/with-runtime-secrets.cjs"]
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]
USER nodejs

FROM builder AS production-deps
RUN npm prune --omit=dev

FROM node:24.24.0-alpine AS runner
WORKDIR /app

# Install dumb-init for proper signal handling
RUN apk add --no-cache dumb-init curl openssl ca-certificates

# Create non-root user for security
RUN addgroup --gid 1001 --system nodejs
RUN adduser --system --uid 1001 nodejs

# Copy necessary files from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/scripts ./scripts
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./

USER nodejs

EXPOSE 5000

ENV PORT=5000 \
    NODE_ENV=production

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD curl -f http://localhost:5000/api/health || exit 1

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--", "node", "scripts/with-runtime-secrets.cjs"]
CMD ["node", "dist/server.js"]
