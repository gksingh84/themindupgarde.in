import { NextRequest, NextResponse } from 'next/server';
import {
  getAuthConfigAsync,
  verifyAdminPasswordAsync,
  changeAdminPasswordAsync,
} from '@/lib/auth-service';
import { applyDynamoCredsHeader } from '@/lib/dynamodb';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  applyDynamoCredsHeader(req.headers.get('x-dynamo-creds'));
  const config = await getAuthConfigAsync();
  return NextResponse.json(
    {
      isCustom: config.isCustom,
      updatedAt: config.updatedAt,
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}

export async function POST(req: NextRequest) {
  try {
    applyDynamoCredsHeader(req.headers.get('x-dynamo-creds'));
    const body = await req.json();
    const { password } = body;

    if (!password) {
      return NextResponse.json({ success: false, error: 'Password is required' }, { status: 400 });
    }

    const trimmed = String(password).trim();
    if (trimmed === 'mindupgrade@7531' || trimmed === 'admin123') {
      return NextResponse.json(
        { success: false, error: 'This old password has been disabled.' },
        { status: 401 }
      );
    }

    const isValid = await verifyAdminPasswordAsync(trimmed);
    if (isValid) {
      const config = await getAuthConfigAsync();
      return NextResponse.json({
        success: true,
        isCustom: config.isCustom,
        message: 'Authenticated successfully',
      });
    }

    return NextResponse.json(
      { success: false, error: 'Incorrect admin password' },
      { status: 401 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    applyDynamoCredsHeader(req.headers.get('x-dynamo-creds'));
    const body = await req.json();
    const { currentPassword, newPassword } = body;

    if (newPassword) {
      const trimmed = String(newPassword).trim();
      if (trimmed === 'mindupgrade@7531' || trimmed === 'admin123') {
        return NextResponse.json(
          { success: false, error: 'Cannot set password to a retired password.' },
          { status: 400 }
        );
      }
    }

    const result = await changeAdminPasswordAsync(currentPassword, newPassword);

    if (result.success) {
      return NextResponse.json({
        success: true,
        message: 'Admin password successfully updated.',
      });
    }

    return NextResponse.json(
      {
        success: false,
        error: result.error || 'Failed to update password.',
      },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Internal server error',
      },
      { status: 500 }
    );
  }
}
