export function isBotChallenge(html: string): boolean {
  return /captcha|robot|unusual traffic|verify you are human/i.test(html);
}

export function isNotFound(html: string): boolean {
  return /page not found|404|rearranged some furniture|seems like we/i.test(html);
}

export const wayfairHeaders = (locale = 'en-US') => ({
  'Accept-Language': locale,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
});
