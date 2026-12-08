import { Metadata } from 'next'
import FeaturesClient from './FeaturesClient'

export const metadata: Metadata = {
  title: 'Features | calo.',
  description: 'Discover all the features that make calo. the ultimate wellness shopping destination. From personal recommendations to discreet packaging and billing.',
}

export default function FeaturesPage() {
  return <FeaturesClient />
}
