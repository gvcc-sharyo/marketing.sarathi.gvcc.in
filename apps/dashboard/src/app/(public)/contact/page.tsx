import { CompanyDetails } from '../../../frame/CompanyDetails'
import { PublicSupportContact } from '../../../frame/SupportContact'
import { Complaints } from '../../../screens/site/Complaints'
import { LegalPage } from '../../../screens/site/LegalPage'

export const metadata = { title: 'Contact us' }

export default function Contact() {
  return (
    <LegalPage
      title="Contact us"
      intro="Who runs Sarathi, where we are, and how to reach a person."
      sections={[
        {
          heading: 'Who we are',
          body: (
            <>
              <p>Sarathi is run by GVCC (GSTIN 29AAJCG5930D1ZK). The service is delivered online.</p>
              <CompanyDetails />
            </>
          ),
        },
        {
          heading: 'Reach a person',
          body: (
            <p>
              <PublicSupportContact />
            </p>
          ),
        },
        { heading: 'Complaints', body: <Complaints /> },
      ]}
    />
  )
}
