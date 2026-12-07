ALTER TABLE "Conversation"
ADD COLUMN "contextType" TEXT,
ADD COLUMN "contextId" TEXT,
ADD COLUMN "contextTitle" TEXT,
ADD COLUMN "dedupeKey" TEXT;

ALTER TABLE "ConversationParticipant"
ADD COLUMN "lastReadAt" TIMESTAMP(3);

ALTER TABLE "Message"
ADD COLUMN "clientMessageId" TEXT;

ALTER TABLE "Conversation"
ADD CONSTRAINT "Conversation_contextType_check"
CHECK ("contextType" IS NULL OR "contextType" IN ('marketplace', 'listing', 'roommate')),
ADD CONSTRAINT "Conversation_contextId_check"
CHECK (
  ("contextType" IS NULL AND "contextId" IS NULL)
  OR ("contextType" IS NOT NULL AND "contextId" IS NOT NULL)
);

WITH participant_pairs AS (
  SELECT
    "conversationId",
    MIN("userId" COLLATE "C") AS "userA",
    MAX("userId" COLLATE "C") AS "userB"
  FROM "ConversationParticipant"
  GROUP BY "conversationId"
  HAVING COUNT(*) = 2
),
ranked_conversations AS (
  SELECT
    conversation."id",
    participant_pairs."userA",
    participant_pairs."userB",
    ROW_NUMBER() OVER (
      PARTITION BY participant_pairs."userA", participant_pairs."userB"
      ORDER BY conversation."createdAt", conversation."id" COLLATE "C"
    ) AS position
  FROM "Conversation" AS conversation
  JOIN participant_pairs
    ON participant_pairs."conversationId" = conversation."id"
  WHERE conversation."contextType" IS NULL
    AND conversation."contextId" IS NULL
)
UPDATE "Conversation" AS conversation
SET "dedupeKey" = ranked_conversations."userA" || ':' || ranked_conversations."userB" || '::'
FROM ranked_conversations
WHERE ranked_conversations."id" = conversation."id"
  AND ranked_conversations.position = 1;

CREATE UNIQUE INDEX "Conversation_dedupeKey_key"
ON "Conversation"("dedupeKey");

CREATE INDEX "Conversation_contextType_contextId_idx"
ON "Conversation"("contextType", "contextId");

CREATE UNIQUE INDEX "Message_conversationId_senderId_clientMessageId_key"
ON "Message"("conversationId", "senderId", "clientMessageId");

CREATE INDEX "Message_conversationId_createdAt_id_idx"
ON "Message"("conversationId", "createdAt", "id");

CREATE INDEX "ConversationParticipant_userId_lastReadAt_idx"
ON "ConversationParticipant"("userId", "lastReadAt");
