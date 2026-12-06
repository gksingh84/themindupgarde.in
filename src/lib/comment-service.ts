import fs from 'fs';
import path from 'path';
import os from 'os';
import { Comment } from '@/types/blog';
import {
  isDynamoDBConfigured,
  getAllCommentsFromDynamoDB,
  saveCommentToDynamoDB,
  updateCommentInDynamoDB,
  deleteCommentFromDynamoDB,
} from '@/lib/dynamodb';

const COMMENTS_FILE = path.join(process.cwd(), 'src', 'data', 'comments.json');
const TMP_COMMENTS_FILE = path.join(os.tmpdir(), 'tmu_comments.json');

export function getCommentsLocal(): Comment[] {
  try {
    if (fs.existsSync(TMP_COMMENTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(TMP_COMMENTS_FILE, 'utf-8'));
      if (Array.isArray(data)) return data;
    }
    if (fs.existsSync(COMMENTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(COMMENTS_FILE, 'utf-8'));
      if (Array.isArray(data)) return data;
    }
  } catch (e) {
    console.warn('Notice reading local comments:', e);
  }
  return [];
}

export function saveCommentsLocal(comments: Comment[]): void {
  try {
    fs.writeFileSync(TMP_COMMENTS_FILE, JSON.stringify(comments, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Error writing tmp comments:', e);
  }

  try {
    const dir = path.dirname(COMMENTS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(COMMENTS_FILE, JSON.stringify(comments, null, 2), 'utf-8');
  } catch {
    // Expected EROFS on serverless Lambda
  }
}

export async function getCommentsServerAsync(postSlug?: string, bypassCache = false): Promise<Comment[]> {
  let comments: Comment[] = [];

  if (isDynamoDBConfigured()) {
    try {
      const dynamoComments = await getAllCommentsFromDynamoDB({ bypassCache });
      if (dynamoComments !== null) {
        // One-time migration: if DynamoDB has 0 comments and local file has some, seed them
        if (dynamoComments.length === 0) {
          const local = getCommentsLocal();
          if (local.length > 0) {
            await Promise.all(local.map(saveCommentToDynamoDB));
            comments = local;
          } else {
            comments = [];
          }
        } else {
          comments = dynamoComments;
        }
      } else {
        comments = getCommentsLocal();
      }
    } catch {
      comments = getCommentsLocal();
    }
  } else {
    comments = getCommentsLocal();
  }

  if (postSlug) {
    const clean = postSlug.toLowerCase().trim();
    return comments.filter((c) => (c.postSlug || '').toLowerCase().trim() === clean);
  }

  return comments;
}

export async function addCommentServerAsync(comment: Comment): Promise<Comment> {
  if (isDynamoDBConfigured()) {
    await saveCommentToDynamoDB(comment).catch(() => {});
  }
  const current = getCommentsLocal();
  const next = [comment, ...current.filter((c) => c.id !== comment.id)];
  saveCommentsLocal(next);
  return comment;
}

export async function updateCommentServerAsync(
  id: string,
  updates: Partial<Comment>
): Promise<Comment | null> {
  let updated: Comment | null = null;
  if (isDynamoDBConfigured()) {
    updated = await updateCommentInDynamoDB(id, updates).catch(() => null);
  }

  const current = getCommentsLocal();
  const idx = current.findIndex((c) => c.id === id);
  if (idx > -1) {
    current[idx] = { ...current[idx], ...updates };
    saveCommentsLocal(current);
    if (!updated) updated = current[idx];
  }

  return updated;
}

export async function deleteCommentServerAsync(id: string): Promise<boolean> {
  let deleted = false;
  if (isDynamoDBConfigured()) {
    deleted = await deleteCommentFromDynamoDB(id).catch(() => false);
  }

  const current = getCommentsLocal();
  const filtered = current.filter((c) => c.id !== id);
  if (filtered.length !== current.length) {
    saveCommentsLocal(filtered);
    deleted = true;
  }
  return deleted;
}
