import { trackWebIdentity } from '@/lib/auth/web-identity';
import type { NextRequest } from 'next/server';
import {
  createAuthDiagnosticCode,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import {
  OtpVerifyRequestSchema,
  toOtpErrorResult,
  verifyOtp,
} from '@/lib/auth/otp';
import {
  jsonWithAuthRateLimitDiagnostics,
  jsonWithCors,
  optionsWithCors,
} from '../../mobile/shared';

export async function OPTIONS() {
  return optionsWithCors();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const parsed = OtpVerifyRequestSchema.safeParse(body);

    if (!parsed.success) {
      return jsonWithCors({ error: 'Invalid request body' }, { status: 400 });
    }

    const finishSignIn = await trackWebIdentity(request);
    const result = await verifyOtp(parsed.data, {
      client: parsed.data.client,
      endpoint: '/api/v1/auth/otp/verify',
      headers: request.headers,
      platform: parsed.data.platform,
      request,
    });

    if (result.status >= 500) {
      const diagnosticCode = createAuthDiagnosticCode('otp_verify');
      logAuthDiagnostic({
        authMethod: 'otp',
        client: parsed.data.client,
        code: diagnosticCode,
        error: result.body.error,
        message: 'OTP verify failed',
        platform: parsed.data.platform,
        request,
        route: '/api/v1/auth/otp/verify',
        stage: 'otp_verify',
        status: result.status,
      });

      return jsonWithAuthRateLimitDiagnostics(
        {
          ...result.body,
          diagnosticCode,
          error: 'Verification failed. Please try again.',
        },
        { policy: 'otp-verify', request, status: result.status }
      );
    }

    const response = jsonWithAuthRateLimitDiagnostics(result.body, {
      policy: 'otp-verify',
      request,
      status: result.status,
    });
    return result.status === 200 && parsed.data.client !== 'mobile'
      ? finishSignIn(response)
      : response;
  } catch (error) {
    const diagnosticCode = createAuthDiagnosticCode('otp_verify');
    logAuthDiagnostic({
      authMethod: 'otp',
      code: diagnosticCode,
      error,
      message: 'OTP verify route failed',
      request,
      route: '/api/v1/auth/otp/verify',
      stage: 'otp_verify',
    });
    const result = toOtpErrorResult(error, 'verify');
    return jsonWithAuthRateLimitDiagnostics(
      { ...result.body, diagnosticCode },
      { policy: 'otp-verify', request, status: result.status }
    );
  }
}
