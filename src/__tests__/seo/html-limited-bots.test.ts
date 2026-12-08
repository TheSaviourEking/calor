// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { HTML_LIMITED_BOT_UA_RE } from 'next/dist/shared/lib/router/utils/html-bots'
import config from '../../../next.config'

// Next keeps only `.source` and compiles it with the `i` flag
// (next/dist/server/config.js, next/dist/server/lib/streaming-metadata.js), so test it that way.
const pattern = () => new RegExp((config.htmlLimitedBots as RegExp).source, 'i')

const MATCH: Record<string, string> = {
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'OAI-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  PerplexityBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  TelegramBot: 'TelegramBot (like TwitterBot)',
  Pinterest: 'Pinterest/0.2 (+https://www.pinterest.com/bot.html)',
  facebookexternalhit: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  Twitterbot: 'Twitterbot/1.0',
  Slackbot: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  WhatsApp: 'WhatsApp/2.23.20.0',
  LinkedInBot: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  Bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Google-InspectionTool': 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)',
}

describe('htmlLimitedBots', () => {
  it('keeps Next’s default pattern verbatim, then adds to it', () => {
    expect((config.htmlLimitedBots as RegExp).source.startsWith(HTML_LIMITED_BOT_UA_RE.source + '|')).toBe(true)
  })

  it.each(Object.entries(MATCH))('matches %s', (_name, ua) => {
    expect(pattern().test(ua)).toBe(true)
  })

  it('does not match a desktop Chrome browser', () => {
    const chrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    expect(pattern().test(chrome)).toBe(false)
  })
})
