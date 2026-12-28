import { PublicSupportContact } from '../../frame/SupportContact'

// How to complain, and by when the customer hears back: the same words on the terms and the privacy notice. The
// times are the ones the consumer e-commerce rules set, and a person has to keep them.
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
    </ul>
  )
}
