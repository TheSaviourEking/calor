import { notFound } from 'next/navigation'
import { db } from '@/lib/db'
import StreamViewerClient from './StreamViewerClient'

interface PageProps {
  params: Promise<{ streamId: string }>
}

export default async function StreamPage({ params }: PageProps) {
  const { streamId } = await params
  const stream = await db.liveStream.findUnique({ where: { id: streamId }, select: { id: true } })
  if (!stream) notFound()
  return <StreamViewerClient />
}
