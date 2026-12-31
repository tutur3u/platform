import { type NextRequest, NextResponse, connection } from 'next/server';
import { z } from 'zod';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import {
  readMobileProviderLogin,
  writeMobileProviderLogin,
} from '@/lib/mobile-provider-login';

const headers = { 'Cache-Control': 'private, no-store' };
const UpdateSchema = z.object({ enabled: z.boolean() }).strict();

export async function GET() {
  await connection();

  const authorization = await authorizeInfrastructureAdminRequest(
    'manage_workspace_roles'
  );
  if (!authorization.ok) return authorization.response;

  try {
    return NextResponse.json(
      await readMobileProviderLogin(authorization.sbAdmin),
      { headers }
    );
  } catch (error) {
    console.error('Failed to read the mobile provider login switch:', error);
    return NextResponse.json(
      { message: 'Failed to read the switch' },
      { headers, status: 500 }
    );
  }
}

/** Saves the switch and answers with the value read back from the database. */
export async function PUT(request: NextRequest) {
  const authorization = await authorizeInfrastructureAdminRequest(
    'manage_workspace_roles'
  );
  if (!authorization.ok) return authorization.response;

  const payload = UpdateSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!payload.success) {
    return NextResponse.json(
      { message: 'Invalid request body' },
      { headers, status: 400 }
    );
  }

  try {
    await writeMobileProviderLogin(authorization.sbAdmin, payload.data.enabled);
    const saved = await readMobileProviderLogin(authorization.sbAdmin);
    if (saved.enabled !== payload.data.enabled) {
      return NextResponse.json(
        { message: 'The switch has another value' },
        { headers, status: 409 }
      );
    }
    return NextResponse.json(saved, { headers });
  } catch (error) {
    console.error('Failed to save the mobile provider login switch:', error);
    return NextResponse.json(
      { message: 'Failed to save the switch' },
      { headers, status: 500 }
    );
  }
}
