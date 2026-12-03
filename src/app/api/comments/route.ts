import { NextResponse } from 'next/server';
import { Comment } from '@/types/blog';
import { sendAdminNotification } from '@/lib/notification-service';
import {
  getCommentsServerAsync,
  addCommentServerAsync,
  updateCommentServerAsync,
  deleteCommentServerAsync,
} from '@/lib/comment-service';
import {
  applyDynamoCredsHeader,
  recordEngagementAnalyticsInDynamoDB,
} from '@/lib/dynamodb';

export async function GET(request: Request) {
  applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
  const { searchParams } = new URL(request.url);
  const postSlug = searchParams.get('postSlug') || undefined;
  const comments = await getCommentsServerAsync(postSlug);
  return NextResponse.json(comments);
}

export async function POST(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const body = await request.json();

    if (!body.postSlug || !body.content || !String(body.content).trim()) {
      return NextResponse.json(
        { error: 'Post slug and comment content are required' },
        { status: 400 }
      );
    }

    const authorName = String(body.authorName || 'Anonymous Thinker').trim();
    const newComment: Comment = {
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      postSlug: String(body.postSlug).trim(),
      parentId: body.parentId || null,
      authorName,
      authorEmail: String(body.authorEmail || '').trim(),
      authorAvatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(authorName)}`,
      content: String(body.content).trim(),
      createdAt: new Date().toISOString().split('T')[0],
      likes: 0,
      status: 'approved',
      isAuthorReply: Boolean(body.isAuthorReply),
    };

    await addCommentServerAsync(newComment);

    // Record comment in daily analytics bucket
    await recordEngagementAnalyticsInDynamoDB('comments', 1).catch(() => {});

    // Trigger admin email notification immediately before response so Lambda doesn't freeze
    try {
      await sendAdminNotification({
        type: 'comment',
        title: `New Comment on "${body.postSlug}"`,
        message: `${newComment.authorName} commented: "${newComment.content}"`,
        details: {
          authorName: newComment.authorName,
          authorEmail: newComment.authorEmail,
          postSlug: newComment.postSlug,
          content: newComment.content,
        },
      });
    } catch (err) {
      console.error('Notification dispatch error on comment:', err);
    }

    return NextResponse.json(newComment, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to post comment', details: String(err) },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { id, content, status } = await request.json();
    if (!id || (!content && !status)) {
      return NextResponse.json(
        { error: 'Comment ID and update fields are required' },
        { status: 400 }
      );
    }

    const updates: Partial<Comment> = {};
    if (content) updates.content = String(content).trim();
    if (status) updates.status = status;

    const updated = await updateCommentServerAsync(String(id), updates);
    if (!updated) {
      return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to update comment', details: String(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    applyDynamoCredsHeader(request.headers.get('x-dynamo-creds'));
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Comment ID is required' }, { status: 400 });
    }

    const deleted = await deleteCommentServerAsync(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: 'Failed to delete comment', details: String(err) },
      { status: 500 }
    );
  }
}
