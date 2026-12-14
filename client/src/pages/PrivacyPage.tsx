import { LegalPage } from '../components/LegalPage';
import { SUPPORT_EMAIL } from '../lib/platform';

// DRAFT: review every statement against how Stub actually runs before publishing.
// The App Store listing needs this page's public URL as the Privacy Policy URL.
const UPDATED = import.meta.env.VITE_LEGAL_UPDATED || 'DRAFT';
const OPERATOR = import.meta.env.VITE_OPERATOR_NAME || 'the Stub team';

export function PrivacyPage() {
  const mail = <a href={`mailto:${SUPPORT_EMAIL}`} className="text-stub-accent hover:underline">{SUPPORT_EMAIL}</a>;
  return (
    <LegalPage title="Privacy Policy" updated={UPDATED}>
      <p>Stub is an app for logging live events you've attended as digital ticket stubs. It is run by {OPERATOR}. Contact: {mail}.</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> your email address, handle, display name, and optional avatar and bio. If you sign up with a password, we store only a one-way hash of it.</li>
        <li><strong>Sign in with Google or Apple:</strong> an account ID and your email address (with Apple, possibly a private relay address).</li>
        <li><strong>Your stubs:</strong> events you log (title, venue, city, date), details you add such as your seat, photos you upload, and the stub images we generate.</li>
        <li><strong>Imports:</strong> Wallet passes and ticket emails you choose to import. We read them to create draft stubs.</li>
        <li><strong>Ticket photos:</strong> when you scan a ticket, we send that photo to Anthropic's Claude to read the event, date, venue and seat. We don't keep the photo.</li>
        <li><strong>Photo places and times:</strong> when you scan your photo library, only each photo's location and time are sent, never the photos, to find events you went to. We don't keep them.</li>
        <li><strong>Social activity:</strong> who you follow, your reactions, collections, and confirmations that you attended an event.</li>
        <li><strong>Reports and blocks:</strong> content you report and accounts you block, so we can act on reports and hide blocked accounts.</li>
        <li><strong>Technical data:</strong> server logs such as IP address and request times, kept for security and debugging.</li>
      </ul>
      <p>We do not sell your data, and we do not use it to track you across other companies' apps or websites.</p>

      <h2>How we use it</h2>
      <p>To run your account, show your stubs and profile, render stub images, power the feed and discovery, process imports, review reports, keep the service secure, and reply to support requests.</p>

      <h2>Who can see what</h2>
      <ul>
        <li>Stubs appear on your profile, in followers' feeds and in event discovery.</li>
        <li>Your handle, display name, avatar and bio are public.</li>
        <li>Your email address is never shown to other users.</li>
        <li>Accounts you block can't see your profile or stubs while signed in, and you won't see theirs.</li>
      </ul>

      <h2>Service providers</h2>
      <p>We use providers to host and run Stub, including hosting and database, file storage, Google and Apple for sign-in, Anthropic to read ticket photos, and TheSportsDB and setlist.fm for game and concert details. They process data only to provide their service to us.</p>

      <h2>Deleting your data</h2>
      <p>You can delete your account at any time in Settings, under Delete account. That permanently removes your profile, stubs, photos, collections, follows and reactions, except records we must keep by law.</p>

      <h2>Your choices</h2>
      <p>You can edit or delete any stub, change your profile, and delete your account. Depending on where you live, you may have rights to access, correct or delete your data; contact {mail}.</p>

      <h2>Children</h2>
      <p>Stub is not for children under 13, and we don't knowingly collect their data.</p>

      <h2>Security</h2>
      <p>Data is sent over HTTPS, passwords are hashed, and access to our systems is limited.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we'll update the date above and tell you in the app if the change is significant.</p>
    </LegalPage>
  );
}
