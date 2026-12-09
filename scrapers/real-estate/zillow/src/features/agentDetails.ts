/**
 * Agent/Realtor details feature for Zillow scraper.
 * Fetches detailed agent information including contact details, social media, and more.
 */

import * as cheerio from 'cheerio';
import type { AgentContact, RunContext } from '../types.js';
import { emptyAgentContact } from '../types.js';
import type { ZillowClient } from '../utils/zillowClient.js';
import {
  extractAgentId,
  extractEmails,
  extractPhoneNumbers,
  extractSocialMedia,
  cleanText,
} from '../utils/parse.js';
import {
  extractContactsFromHtml,
  mergeContacts,
  normalizeWebsiteUrl,
  type WebsiteContactResult,
} from '../utils/websiteContact.js';

/**
 * Fetch agent details by agent ID.
 * Also scrapes agent website for additional contact info.
 */
export async function fetchAgentDetails(
  client: ZillowClient,
  agentId: string,
  scrapeWebsite = true,
): Promise<AgentContact | null> {
  try {
    const url = `https://www.zillow.com/profile/${agentId}/`;
    const html = await client.fetchHtml(url, { warmup: false });
    const agent = parseAgentDetails(html, agentId);
    if (agent && scrapeWebsite && agent.website) {
      await enrichAgentFromWebsite(client, agent);
    }
    return agent;
  } catch {
    return null;
  }
}

/**
 * Fetch agent details by URL.
 * Also scrapes agent website for additional contact info.
 */
export async function fetchAgentDetailsByUrl(
  client: ZillowClient,
  url: string,
  scrapeWebsite = true,
): Promise<AgentContact | null> {
  try {
    const html = await client.fetchHtml(url, { warmup: false });
    const agentId = extractAgentId(url);
    const agent = parseAgentDetails(html, agentId);
    if (agent && scrapeWebsite && agent.website) {
      await enrichAgentFromWebsite(client, agent);
    }
    return agent;
  } catch {
    return null;
  }
}

/**
 * Scrape the agent's personal/brokerage website for contact info.
 */
async function enrichAgentFromWebsite(
  client: ZillowClient,
  agent: AgentContact,
): Promise<void> {
  if (!agent.website) return;

  const normalizedUrl = normalizeWebsiteUrl(agent.website);
  if (!normalizedUrl) return;

  try {
    const html = await client.fetchWebsiteHtml(normalizedUrl);
    if (!html) return;

    const contacts = extractContactsFromHtml(html);

    // Merge emails (prefer existing, add new)
    if (!agent.email && contacts.emails.length > 0) {
      agent.email = contacts.emails[0];
    }

    // Merge phones
    for (const phone of contacts.phones) {
      if (!agent.phoneNumbers.includes(phone)) {
        agent.phoneNumbers.push(phone);
      }
    }
    if (!agent.phone && agent.phoneNumbers.length > 0) {
      agent.phone = agent.phoneNumbers[0];
    }

    // Merge social media (prefer existing)
    for (const [platform, url] of Object.entries(contacts.socialMedia)) {
      if (url && !agent.socialMedia[platform as keyof typeof agent.socialMedia]) {
        (agent.socialMedia as Record<string, string | null>)[platform] = url;
      }
    }

    // Merge addresses
    if (contacts.addresses.length > 0 && !agent.officeAddress) {
      agent.officeAddress = contacts.addresses[0];
    }
  } catch {
    // Non-fatal — website scraping is best-effort
  }
}

/**
 * Parse agent details from Zillow HTML.
 */
function parseAgentDetails(html: string, agentId: string | null): AgentContact | null {
  const $ = cheerio.load(html);
  const agent = emptyAgentContact();

  // Extract data from script tags
  const scriptData = extractAgentDataFromScripts($);
  if (scriptData) {
    mapZillowDataToAgent(scriptData, agent, agentId);
  }

  // Fallback: Parse from HTML if script data not found
  if (!agent.agentName) {
    parseAgentFromHtml($, agent, agentId);
  }

  // Extract additional contact info from page content
  const pageText = $.text();
  enrichAgentContact(agent, pageText, $);

  // Only return if we have some data
  if (agent.agentName || agent.phone || agent.email) {
    agent.lastUpdated = new Date().toISOString();
    return agent;
  }

  return null;
}

/**
 * Extract agent data from script tags.
 */
function extractAgentDataFromScripts($: ReturnType<typeof cheerio.load>): Record<string, unknown> | null {
  // Try __NEXT_DATA__ first
  const nextDataScript = $('script#__NEXT_DATA__').html();
  if (nextDataScript) {
    try {
      const data = JSON.parse(nextDataScript);
      if (data.props?.pageProps?.agent) {
        return data.props.pageProps.agent;
      }
      if (data.props?.pageProps?.apiData) {
        return data.props.pageProps.apiData;
      }
    } catch {
      // Continue to next method
    }
  }

  // Try to find other script tags with agent data
  const scripts = $('script').toArray();
  for (const script of scripts) {
    const content = $(script).html();
    if (!content) continue;

    // Look for agent data patterns
    if (content.includes('"agentId"') || content.includes('"displayName"')) {
      try {
        const jsonMatch = content.match(/({[\s\S]*"agentId"[\s\S]*})/);
        if (jsonMatch) {
          const data = JSON.parse(jsonMatch[1]);
          if (data.agentId || data.displayName) return data;
        }
      } catch {
        // Continue
      }
    }
  }

  return null;
}

/**
 * Map Zillow's agent data to our AgentContact type.
 */
function mapZillowDataToAgent(
  data: Record<string, unknown>,
  agent: AgentContact,
  agentId: string | null,
): void {
  // Basic info
  if (data.agentId) agent.agentId = String(data.agentId);
  else if (agentId) agent.agentId = agentId;

  if (data.displayName) agent.agentName = String(data.displayName);
  else if (data.name) agent.agentName = String(data.name);

  if (data.title) agent.agentTitle = String(data.title);
  if (data.profileImage) agent.profileImageUrl = String(data.profileImage);
  else if (data.photoUrl) agent.profileImageUrl = String(data.photoUrl);

  // Contact info
  if (data.email) agent.email = String(data.email);
  if (data.phone) agent.phone = String(data.phone);
  if (data.fax) agent.fax = String(data.fax);

  // Website
  if (data.website) agent.website = String(data.website);
  else if (data.personalWebsite) agent.website = String(data.personalWebsite);

  // Social media
  if (data.facebookUrl) agent.socialMedia.facebook = String(data.facebookUrl);
  if (data.twitterUrl) agent.socialMedia.twitter = String(data.twitterUrl);
  if (data.linkedinUrl) agent.socialMedia.linkedin = String(data.linkedinUrl);
  if (data.instagramUrl) agent.socialMedia.instagram = String(data.instagramUrl);
  if (data.youtubeUrl) agent.socialMedia.youtube = String(data.youtubeUrl);
  if (data.tiktokUrl) agent.socialMedia.tiktok = String(data.tiktokUrl);
  if (data.pinterestUrl) agent.socialMedia.pinterest = String(data.pinterestUrl);

  // License
  if (data.licenseNumber) agent.licenseNumber = String(data.licenseNumber);
  if (data.licenseState) agent.licenseState = String(data.licenseState);
  if (data.licenseExpiration) agent.licenseExpiration = String(data.licenseExpiration);
  if (data.yearsExperience) agent.yearsExperience = Number(data.yearsExperience);

  // Brokerage
  if (data.brokerageName) agent.brokerageName = String(data.brokerageName);
  if (data.brokerageUrl) agent.brokerageUrl = String(data.brokerageUrl);
  if (data.brokeragePhone) agent.brokeragePhone = String(data.brokeragePhone);
  if (data.brokerageAddress) agent.brokerageAddress = String(data.brokerageAddress);

  // Service areas
  if (data.serviceAreas && Array.isArray(data.serviceAreas)) {
    agent.serviceAreas = data.serviceAreas.map((area: unknown) => String(area));
  }

  // Office address
  if (data.officeAddress) {
    const office = data.officeAddress as Record<string, unknown>;
    if (office.street) agent.officeAddress = String(office.street);
    if (office.city) agent.officeCity = String(office.city);
    if (office.state) agent.officeState = String(office.state);
    if (office.zipcode) agent.officeZip = String(office.zipcode);
  }

  // Performance
  if (data.recentSales) agent.recentSales = Number(data.recentSales);
  if (data.activeListings) agent.activeListings = Number(data.activeListings);
  if (data.averageRating) agent.averageRating = Number(data.averageRating);
  if (data.reviewCount) agent.reviewCount = Number(data.reviewCount);

  // Specializations
  if (data.specializations && Array.isArray(data.specializations)) {
    agent.specializations = data.specializations.map((s: unknown) => String(s));
  }

  // Languages
  if (data.languages && Array.isArray(data.languages)) {
    agent.languages = data.languages.map((l: unknown) => String(l));
  }
}

/**
 * Parse agent data from HTML elements as fallback.
 */
function parseAgentFromHtml(
  $: ReturnType<typeof cheerio.load>,
  agent: AgentContact,
  agentId: string | null,
): void {
  if (agentId) agent.agentId = agentId;

  // Agent name
  const name = $('[data-test="agent-name"], h1[class*="name"], [class*="profile-name"]').first().text().trim();
  if (name) agent.agentName = name;

  // Agent title
  const title = $('[data-test="agent-title"], [class*="agent-title"], [class*="job-title"]').first().text().trim();
  if (title) agent.agentTitle = title;

  // Profile image
  const profileImg = $('[data-test="agent-photo"] img, [class*="profile-photo"] img').first().attr('src');
  if (profileImg) agent.profileImageUrl = profileImg;

  // Contact info
  const phone = $('[data-test="agent-phone"], [class*="agent-phone"]').first().text().trim();
  if (phone) {
    agent.phone = phone;
    agent.phoneNumbers = [phone];
  }

  const email = $('[data-test="agent-email"] a[href^="mailto:"], [class*="agent-email"] a[href^="mailto:"]').first()
    .attr('href')
    ?.replace('mailto:', '');
  if (email) agent.email = email;

  // Website
  const website = $('a[href*="http"]').filter((_, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().toLowerCase();
    return (
      (text.includes('website') || text.includes('visit') || text.includes('www')) &&
      !href.includes('zillow.com') &&
      !href.includes('facebook.com') &&
      !href.includes('twitter.com') &&
      !href.includes('linkedin.com') &&
      !href.includes('instagram.com')
    );
  }).first().attr('href');
  if (website) agent.website = website;

  // Brokerage
  const brokerage = $('[data-test="brokerage"], [class*="brokerage-name"]').first().text().trim();
  if (brokerage) agent.brokerageName = brokerage;

  // Service areas
  const serviceAreas: string[] = [];
  $('[data-test="service-areas"] li, [class*="service-area"]').each((_, el) => {
    const area = $(el).text().trim();
    if (area) serviceAreas.push(area);
  });
  if (serviceAreas.length) agent.serviceAreas = serviceAreas;

  // Reviews
  const reviewCount = $('[data-test="review-count"], [class*="review-count"]').first().text().trim();
  if (reviewCount) {
    const match = reviewCount.match(/(\d+)/);
    if (match) agent.reviewCount = parseInt(match[1], 10);
  }

  const averageRating = $('[data-test="rating"], [class*="star-rating"]').first().text().trim();
  if (averageRating) {
    const match = averageRating.match(/([\d.]+)/);
    if (match) agent.averageRating = parseFloat(match[1]);
  }
}

/**
 * Enrich agent contact with additional info from page content.
 */
function enrichAgentContact(
  agent: AgentContact,
  pageText: string,
  $: ReturnType<typeof cheerio.load>,
): void {
  // Extract emails from page
  const emails = extractEmails(pageText);
  if (!agent.email && emails.length > 0) {
    agent.email = emails[0];
  }

  // Extract phone numbers from page
  const phones = extractPhoneNumbers(pageText);
  for (const phone of phones) {
    if (!agent.phoneNumbers.includes(phone)) {
      agent.phoneNumbers.push(phone);
    }
  }
  if (!agent.phone && agent.phoneNumbers.length > 0) {
    agent.phone = agent.phoneNumbers[0];
  }

  // Extract social media from page
  const socialMedia = extractSocialMedia(pageText);
  if (!agent.socialMedia.facebook && socialMedia.facebook) {
    agent.socialMedia.facebook = socialMedia.facebook;
  }
  if (!agent.socialMedia.twitter && socialMedia.twitter) {
    agent.socialMedia.twitter = socialMedia.twitter;
  }
  if (!agent.socialMedia.linkedin && socialMedia.linkedin) {
    agent.socialMedia.linkedin = socialMedia.linkedin;
  }
  if (!agent.socialMedia.instagram && socialMedia.instagram) {
    agent.socialMedia.instagram = socialMedia.instagram;
  }
  if (!agent.socialMedia.youtube && socialMedia.youtube) {
    agent.socialMedia.youtube = socialMedia.youtube;
  }
  if (!agent.socialMedia.tiktok && socialMedia.tiktok) {
    agent.socialMedia.tiktok = socialMedia.tiktok;
  }
  if (!agent.socialMedia.pinterest && socialMedia.pinterest) {
    agent.socialMedia.pinterest = socialMedia.pinterest;
  }

  // Extract languages
  if (!agent.languages.length) {
    const langMatch = pageText.match(/(?:speaks?|fluent in|languages?)[:\s]+([^.]+)/i);
    if (langMatch) {
      const langs = langMatch[1].split(/,|and/).map((l) => l.trim()).filter(Boolean);
      agent.languages = langs;
    }
  }

  // Extract specializations
  if (!agent.specializations.length) {
    const specMatch = pageText.match(/(?:specializ(?:es|ing)|focus(?:es|ing)) in[:\s]+([^.]+)/i);
    if (specMatch) {
      const specs = specMatch[1].split(/,|and/).map((s) => s.trim()).filter(Boolean);
      agent.specializations = specs;
    }
  }
}