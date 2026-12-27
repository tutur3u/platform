import { View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AuthResult, AuthService, ParentUser } from '../auth/auth-service';
import { disabledSecurityChallenge } from '../auth/security-check';
import { parseInvoiceDetails } from '../data/invoices';
import { parseChildDetail, parseChildren } from '../data/models';
import { parseNotices } from '../data/notices';
import { parseReport, parseReports } from '../data/reports';
import { AppSession } from '../state/app-session';
import type { AppServices } from '../ui/app';
import {
  childA,
  childrenJson,
  detailJson,
  invoiceJson,
  noticesJson,
  parent,
  reportJson,
  reportsJson,
} from './family';

// This entry never constructs the online services or reads a stored account.
export function createPreview(): AppServices {
  let change: (user: ParentUser | null) => void = () => {};
  const unavailable = async (): Promise<AuthResult> => ({
    status: 'failed',
    failure: 'invalidCredentials',
  });
  const auth: AuthService = {
    currentUser: null,
    pendingSecondFactorEmail: null,
    start: async () => {},
    onUserChange: (listener) => {
      change = listener;
    },
    accessToken: async () => null,
    codeSignInAvailable: async () => false,
    passwordLogin: unavailable,
    sendOtp: unavailable,
    verifyOtp: unavailable,
    verifySecondFactor: unavailable,
    cancelSecondFactor: async () => true,
    signOut: async () => {
      change(null);
      return true;
    },
  };
  const notices = parseNotices(noticesJson());
  const session = new AppSession(auth, {
    children: async () => parseChildren(childrenJson()),
    child: async (id) => {
      const detail = detailJson(id);
      if (id === childA)
        for (const invoice of detail.invoices)
          invoice.paidAmount = invoice.amount;
      return parseChildDetail(detail);
    },
    reports: async (id) => parseReports(reportsJson(id)).reports,
    report: async (id, key) => {
      const record = reportJson(id);
      const summary = reportsJson(id).reports.find((item) => item.id === key);
      if (!summary) throw new Error('Unknown sample report');
      return parseReport({
        ...record,
        report: {
          ...summary,
          records:
            key === reportsJson(id).reports[0]?.id
              ? record.report.records
              : null,
        },
      }).report;
    },
    invoice: async (id) =>
      parseInvoiceDetails(
        invoiceJson(
          id,
          id === childA
            ? { paidAmount: '150000', paidAt: '2026-01-04T00:00:00Z' }
            : {}
        )
      ).invoice,
    notices: async () => notices.map((item) => ({ ...item })),
    markNoticesRead: async (ids) => {
      for (const item of notices) if (ids.includes(item.id)) item.read = true;
    },
    saveDevice: async () => {},
    removeDevice: async () => {},
  });
  void session.start();
  return {
    auth,
    session,
    missingConfig: [],
    challenge: disabledSecurityChallenge,
    preview: (language, signedIn, select) => {
      const vi = language === 'vi';
      return (
        <SafeAreaView
          testID="EASY_OFFLINE_FAMILY_V1"
          edges={['top']}
          style={{ backgroundColor: '#153451' }}
        >
          <Text style={{ textAlign: 'center', color: 'white', padding: 6 }}>
            {vi
              ? 'Bản thử nghiệm • Dữ liệu giả lập'
              : 'Offline demo • Fictional family'}
          </Text>
          {!signedIn && (
            <View style={{ padding: 24, gap: 16 }}>
              <Text variant="headlineSmall" style={{ color: 'white' }}>
                EASY Learning Center
              </Text>
              <Button mode="contained" onPress={() => change(parent)}>
                {vi ? 'Xem gia đình mẫu' : 'Explore sample family'}
              </Button>
              <Button
                textColor="white"
                onPress={() => select(vi ? 'en' : 'vi')}
              >
                {vi ? 'English' : 'Tiếng Việt'}
              </Button>
            </View>
          )}
        </SafeAreaView>
      );
    },
  };
}
