import { LegalPage } from '../components/LegalPage';
import { SUPPORT_EMAIL } from '../lib/platform';

// DRAFT: App Review Guideline 1.2 requires terms that users agree to, with
// no tolerance for objectionable content or abusive users. Review before publishing.
const UPDATED = import.meta.env.VITE_LEGAL_UPDATED || 'DRAFT';
const OPERATOR = import.meta.env.VITE_OPERATOR_NAME || 'the Stub team';

export function TermsPage() {
  const mail = <a href={`mailto:${SUPPORT_EMAIL}`} className="text-stub-accent hover:underline">{SUPPORT_EMAIL}</a>;
  return (
    <LegalPage title="Terms of Use" updated={UPDATED}>
      <p>These terms cover your use of Stub, run by {OPERATOR}. By creating an account you agree to them.</p>

      <h2>No objectionable content or abusive behavior</h2>
      <p>Stub has zero tolerance for objectionable content and abusive users. You may not post anything that is hateful, harassing, threatening, sexually explicit, violent, illegal, or that infringes someone else's rights, and you may not use Stub to bully or impersonate anyone.</p>
      <ul>
        <li>Use the ••• menu on any stub or profile to report it or block the account.</li>
        <li>We review reports within 24 hours, remove content that breaks these terms, and remove accounts that post it.</li>
      </ul>

      <h2>Your content</h2>
      <p>You own the stubs and photos you post. You give us permission to store, display and share them within Stub so the service works, for as long as they're on your account.</p>

      <h2>Your account</h2>
      <p>Keep your sign-in details safe. You can delete your account at any time in Settings. We may suspend or close accounts that break these terms.</p>

      <h2>The service</h2>
      <p>Stub is provided as is. We may change or stop features, and we aren't liable for losses from using it, to the extent the law allows.</p>

      <h2>Contact</h2>
      <p>Questions or reports: {mail}.</p>
    </LegalPage>
  );
}
