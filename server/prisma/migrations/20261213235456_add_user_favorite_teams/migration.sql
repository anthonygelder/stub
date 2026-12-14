-- AlterTable
ALTER TABLE "users" ADD COLUMN     "favorite_teams" JSONB NOT NULL DEFAULT '[]';
