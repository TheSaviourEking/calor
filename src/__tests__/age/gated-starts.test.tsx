import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import { ADULT_CONFIRMED_EVENT } from '@/lib/age/client'

// A fake socket that records what the page asks of it. `io` is the factory the pages call.
type FakeSocket = {
  handlers: Record<string, (data?: unknown) => void>
  emit: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}
const sockets: FakeSocket[] = []
const io = vi.fn(() => {
  const handlers: Record<string, (data?: unknown) => void> = {}
  const socket = {
    handlers,
    on: vi.fn((event: string, cb: (data?: unknown) => void) => {
      handlers[event] = cb
    }),
    emit: vi.fn(),
    disconnect: vi.fn(),
  }
  sockets.push(socket)
  return socket
})
vi.mock('socket.io-client', () => ({ io: (...args: unknown[]) => io(...(args as [])) }))

vi.mock('next/navigation', () => ({ useParams: () => ({ streamId: 'stream-1' }) }))
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: ({ children }: { children: React.ReactNode }) => <div data-testid="livekit-room">{children}</div>,
  useTracks: () => [],
  VideoTrack: () => null,
  RoomAudioRenderer: () => null,
}))
vi.mock('livekit-client', () => ({ Track: { Source: { Camera: 'camera', ScreenShare: 'screen_share' } } }))
vi.mock('@livekit/components-styles', () => ({}))
vi.mock('@/components/layout/ClientWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}))
vi.mock('@/stores', () => ({
  useCartStore: () => ({ addItem: vi.fn(), openCart: vi.fn() }),
  useLocaleStore: () => ({ formatPrice: (n: number) => `$${n}` }),
}))

import CookieConsent from '@/components/layout/CookieConsent'
import ChatbotWidget from '@/components/chatbot/ChatbotWidget'
import SupportChatClient from '@/app/support/SupportChatClient'
import StreamViewerClient from '@/app/live/[streamId]/StreamViewerClient'

const fetchMock = vi.fn()

function answerYes() {
  act(() => {
    document.documentElement.setAttribute('data-adult', '')
    window.dispatchEvent(new Event(ADULT_CONFIRMED_EVENT))
  })
}

function fetchedUrls(): string[] {
  return fetchMock.mock.calls.map(([url]) => String(url))
}

const liveStream = {
  id: 'stream-1',
  title: 'Evening edit',
  description: null,
  status: 'live',
  streamKey: 'k',
  scheduledStart: null,
  allowChat: true,
  allowQuestions: true,
  host: { id: 'h', displayName: 'Host', bio: null, avatar: null, isVerified: true, totalStreams: 3, averageRating: 4.5 },
  products: [],
  offers: [],
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-adult')
  localStorage.clear()
  document.cookie = 'calor_consent=; path=/; max-age=0'
  document.cookie = 'calor_age_verified=; path=/; max-age=0'
  sockets.length = 0
  io.mockClear()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/age-confirmation') return new Response(null, { status: 204 })
    if (url.startsWith('/api/chatbot')) return Response.json({ messages: [] })
    if (url === '/api/streams/stream-1') return Response.json({ stream: liveStream, viewerCount: 2 })
    if (url === '/api/streams/stream-1/token') return Response.json({ token: 'lk-token', wsUrl: 'wss://lk' })
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CookieConsent waits for the age answer', () => {
  beforeEach(() => vi.useFakeTimers())

  it('does not appear without an answer, even after 2 s', () => {
    render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
  })

  it('appears 1 s after the answer arrives', () => {
    render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(2000))
    answerYes()
    act(() => vi.advanceTimersByTime(999))
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument()
  })

  it('appears after its 1 s delay for someone who already answered', () => {
    document.documentElement.setAttribute('data-adult', '')
    render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument()
  })

  it('stays hidden once cookie consent was given', () => {
    document.documentElement.setAttribute('data-adult', '')
    document.cookie = 'calor_consent=x; path=/'
    render(<CookieConsent />)
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('button', { name: 'OK' })).toBeNull()
  })
})

describe('ChatbotWidget creates its session only when opened after an answer', () => {
  const CHAT_CONFIRM = 'calo. is for adults. Confirm to start a chat.'

  it('mounting writes no chatbot_session and fetches nothing', () => {
    document.documentElement.setAttribute('data-adult', '')
    render(<ChatbotWidget />)
    expect(localStorage.getItem('chatbot_session')).toBeNull()
    expect(fetchedUrls().some((u) => u.startsWith('/api/chatbot'))).toBe(false)
  })

  it('opening without an answer shows the inline confirm in the panel and creates no id', () => {
    render(<ChatbotWidget />)
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    expect(screen.getByText(CHAT_CONFIRM)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close chat' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Ask me anything...')).toBeNull()
    expect(localStorage.getItem('chatbot_session')).toBeNull()
    expect(fetchedUrls().some((u) => u.startsWith('/api/chatbot'))).toBe(false)
  })

  it('opening with an answer creates the id and loads the conversation', async () => {
    document.documentElement.setAttribute('data-adult', '')
    render(<ChatbotWidget />)
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    expect(screen.queryByText(CHAT_CONFIRM)).toBeNull()
    await waitFor(() => expect(localStorage.getItem('chatbot_session')).toMatch(/.+/))
    const id = localStorage.getItem('chatbot_session') as string
    await waitFor(() => expect(fetchedUrls()).toContain(`/api/chatbot?sessionId=${id}`))
  })

  it('reuses an id stored by an earlier visit', async () => {
    document.documentElement.setAttribute('data-adult', '')
    localStorage.setItem('chatbot_session', 'earlier-id')
    render(<ChatbotWidget />)
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    await waitFor(() => expect(fetchedUrls()).toContain('/api/chatbot?sessionId=earlier-id'))
    expect(localStorage.getItem('chatbot_session')).toBe('earlier-id')
  })

  it('answering Yes in the panel creates the id and shows the chat', async () => {
    render(<ChatbotWidget />)
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, continue' }))
    await waitFor(() => expect(localStorage.getItem('chatbot_session')).toMatch(/.+/))
    expect(screen.getByPlaceholderText('Ask me anything...')).toBeInTheDocument()
    expect(screen.queryByText(CHAT_CONFIRM)).toBeNull()
  })
})

describe('SupportChatClient starts no session before an answer', () => {
  const SUPPORT_CONFIRM = 'calo. is for adults. Confirm to start a chat.'

  it('"Start Anonymous Chat" without an answer shows the inline confirm and opens no socket', () => {
    render(<SupportChatClient />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Anonymous Chat' }))
    expect(screen.getByText(SUPPORT_CONFIRM)).toBeInTheDocument()
    expect(io).not.toHaveBeenCalled()
  })

  it('answering Yes then starts the session', async () => {
    render(<SupportChatClient />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Anonymous Chat' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, continue' }))
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1))
    act(() => sockets[0].handlers.connect())
    expect(sockets[0].emit).toHaveBeenCalledWith('start_session', {})
    expect(sockets[0].disconnect).not.toHaveBeenCalled()
  })

  it('"Start Anonymous Chat" with an answer starts the session at once', () => {
    document.documentElement.setAttribute('data-adult', '')
    render(<SupportChatClient />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Anonymous Chat' }))
    expect(screen.queryByText(SUPPORT_CONFIRM)).toBeNull()
    expect(io).toHaveBeenCalledTimes(1)
  })

  it('a stored session is not rejoined until there is an answer', () => {
    localStorage.setItem('calor_support_session', 'old-session')
    render(<SupportChatClient />)
    expect(io).not.toHaveBeenCalled()
    answerYes()
    expect(io).toHaveBeenCalledTimes(1)
    act(() => sockets[0].handlers.connect())
    expect(sockets[0].emit).toHaveBeenCalledWith('rejoin_session', { sessionId: 'old-session' })
  })

  it('with a stored session, answering Yes via "Start Anonymous Chat" opens exactly one socket', async () => {
    localStorage.setItem('calor_support_session', 'old-session')
    render(<SupportChatClient />)
    fireEvent.click(screen.getByRole('button', { name: 'Start Anonymous Chat' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, continue' }))
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(io).toHaveBeenCalledTimes(1)
    act(() => sockets[0].handlers.connect())
    expect(sockets[0].emit).toHaveBeenCalledWith('start_session', {})
  })
})

describe('StreamViewerClient joins nothing before an answer', () => {
  const STREAM_CONFIRM = 'calo. is for adults. Confirm to watch the stream.'

  it('shows the inline confirm in the player’s place; no socket, no LiveKit token', async () => {
    render(<StreamViewerClient />)
    expect(await screen.findByText(STREAM_CONFIRM)).toBeInTheDocument()
    expect(screen.getByText('Evening edit')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 20))
    expect(io).not.toHaveBeenCalled()
    expect(fetchedUrls()).not.toContain('/api/streams/stream-1/token')
    expect(screen.queryByTestId('livekit-room')).toBeNull()
  })

  it('with an answer, connects, joins the stream and mounts the player', async () => {
    document.documentElement.setAttribute('data-adult', '')
    render(<StreamViewerClient />)
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1))
    act(() => sockets[0].handlers.connect())
    expect(sockets[0].emit).toHaveBeenCalledWith('join_stream', expect.objectContaining({ streamId: 'stream-1' }))
    expect(await screen.findByTestId('livekit-room')).toBeInTheDocument()
    expect(screen.queryByText(STREAM_CONFIRM)).toBeNull()
  })

  it('answering Yes in the player’s place starts the stream', async () => {
    render(<StreamViewerClient />)
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, continue' }))
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('livekit-room')).toBeInTheDocument()
  })

  it('stores no guest id before an answer', async () => {
    render(<StreamViewerClient />)
    await screen.findByText(STREAM_CONFIRM)
    await new Promise((r) => setTimeout(r, 20))
    expect(localStorage.getItem('stream_guest_id')).toBeNull()
  })

  it('stores the guest id once answered and joins with that same id', async () => {
    render(<StreamViewerClient />)
    await screen.findByText(STREAM_CONFIRM)
    answerYes()
    await waitFor(() => expect(localStorage.getItem('stream_guest_id')).toMatch(/^guest_/))
    await waitFor(() => expect(io).toHaveBeenCalled())
    act(() => sockets[sockets.length - 1].handlers.connect())
    expect(sockets[sockets.length - 1].emit).toHaveBeenCalledWith(
      'join_stream',
      expect.objectContaining({ guestId: localStorage.getItem('stream_guest_id') }),
    )
  })

  it('keeps a guest id stored by an earlier visit', async () => {
    document.documentElement.setAttribute('data-adult', '')
    localStorage.setItem('stream_guest_id', 'guest_earlier')
    render(<StreamViewerClient />)
    await waitFor(() => expect(io).toHaveBeenCalledTimes(1))
    act(() => sockets[0].handlers.connect())
    expect(sockets[0].emit).toHaveBeenCalledWith('join_stream', expect.objectContaining({ guestId: 'guest_earlier' }))
    expect(localStorage.getItem('stream_guest_id')).toBe('guest_earlier')
  })

  it('disables the chat box with a hint until answered', async () => {
    render(<StreamViewerClient />)
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }))
    const box = screen.getByPlaceholderText('Say something...')
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription(CHAT_HINT)
    answerYes()
    await waitFor(() => expect(screen.getByPlaceholderText('Say something...')).toBeEnabled())
    expect(screen.queryByText(CHAT_HINT)).toBeNull()
  })
})

const CHAT_HINT = 'Answer the age question in the player to chat.'
