import { PublicSupportContact } from '../../frame/SupportContact'

// How to complain, and by when the customer hears back: the same words on the terms and the privacy notice. The
// general times are the ones the consumer e-commerce rules set, the shorter ones for content are from the IT Rules
// (rule 3(2), as amended in February 2026). A person has to keep them.
export function Complaints() {
  return (
    <ul className="plain-list">
      <li>
        Write to our Grievance Officer, Yesu Babu, at GVCC with the subject “Complaint”:{' '}
        <PublicSupportContact />
      </li>
      <li>
        We will confirm that we have it within 48 hours, send you a copy of the complaint as we recorded it,
        and settle it within one month.
      </li>
      <li>
        If you say that something made or published with the service is unlawful or harmful, or pretends to be
        you, we confirm within 24 hours, settle it within 7 days, and act sooner where the law requires.
      </li>
    </ul>
  )
}
