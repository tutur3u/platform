import { proposeConsentLegalPublication } from './consent/revision-2026-12-17';
import { proposeCurrentPracticeLegalPublication } from './consent/revision-current-practice';
import { proposeMailGoogleLegalPublication } from './mail-google-revision-2026-11-21';
import { proposeMeetAiLegalPublication } from './meet-ai-revision-2026-11-12';
import { proposeMobilePrivacyLegalPublication } from './mobile-privacy-revision-2026-11-26';
import { proposeProviderStatementsLegalPublication } from './provider-statements-revision-2026-12-17';
import type { LegalDocument } from './types';

/** Applies the dated canonical revisions, oldest first, to a baseline document. */
export function proposeCanonicalLegalPublication(
  document: LegalDocument
): LegalDocument {
  return proposeProviderStatementsLegalPublication(
    proposeCurrentPracticeLegalPublication(
      proposeConsentLegalPublication(
        proposeMobilePrivacyLegalPublication(
          proposeMailGoogleLegalPublication(
            proposeMeetAiLegalPublication(document)
          )
        )
      )
    )
  );
}
