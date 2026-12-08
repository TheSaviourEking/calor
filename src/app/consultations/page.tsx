import { Metadata } from 'next'
import ClientWrapper from '@/components/layout/ClientWrapper'
import ConsultationsClient from './ConsultationsClient'

export const metadata: Metadata = {
  title: 'Virtual Consultations',
  description: 'A private conversation about the products, at your own pace.'
}

export default function ConsultationsPage() {
  return (
    <ClientWrapper>
      <ConsultationsClient />
    </ClientWrapper>
  )
}
