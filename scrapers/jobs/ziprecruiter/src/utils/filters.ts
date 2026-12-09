import type {
    AppJobResult,
    EducationLevel,
    JobExperienceLevel,
    JobRecord,
    JobRemote,
    JobType,
    NormalizedInput,
} from '../types.js';
import { cleanText, toNumber } from './fields.js';

const EXPERIENCE_PATTERNS: Record<JobExperienceLevel, RegExp[]> = {
    internship: [/\bintern(ship)?\b/i, /\bco-?op\b/i],
    entry: [/\bentry[\s-]?level\b/i, /\bjunior\b/i, /\bjr\.?\b/i, /\bgraduate\b/i, /\bnew grad\b/i],
    associate: [/\bassociate\b/i, /\bii\b/i],
    mid_senior: [/\bmid[\s-]?level\b/i, /\bsenior\b/i, /\bsr\.?\b/i, /\biii\b/i, /\bstaff\b/i, /\blead\b/i],
    director: [/\bdirector\b/i, /\bhead of\b/i],
    executive: [/\bexecutive\b/i, /\bvp\b/i, /\bchief\b/i, /\bceo\b/i, /\bcto\b/i, /\bcfo\b/i, /\bpresident\b/i],
};

const EDUCATION_PATTERNS: Record<EducationLevel, RegExp[]> = {
    high_school: [/\bhigh school\b/i, /\bged\b/i, /\bhs diploma\b/i],
    associate: [/\bassociate(?:'s)? degree\b/i, /\ba\.?a\.?\b/i, /\ba\.?s\.?\b/i],
    bachelor: [/\bbachelor(?:'s)?\b/i, /\bb\.?s\.?\b/i, /\bb\.?a\.?\b/i, /\bundergraduate\b/i],
    master: [/\bmaster(?:'s)?\b/i, /\bm\.?s\.?\b/i, /\bm\.?a\.?\b/i, /\bmba\b/i],
    doctorate: [/\bdoctor(?:ate)?\b/i, /\bph\.?d\.?\b/i, /\bdoctoral\b/i],
};

function annualizedPay(value: number | null, period: string | null): number | null {
    if (value === null) return null;
    const p = (period ?? 'year').toLowerCase();
    if (p.includes('hour')) return value * 2080;
    if (p.includes('month')) return value * 12;
    if (p.includes('week')) return value * 52;
    if (p.includes('day')) return value * 260;
    return value;
}

function inferWorkplace(job: AppJobResult): JobRemote | null {
    const remoteType = cleanText(String(job.remote_type ?? ''))?.toLowerCase() ?? '';
    if (remoteType.includes('remote') && !remoteType.includes('hybrid')) return 'remote';
    if (remoteType.includes('hybrid')) return 'hybrid';
    if (remoteType.includes('onsite') || remoteType.includes('on-site') || remoteType.includes('on site')) {
        return 'onsite';
    }

    const location = [job.job_city, job.job_state, job.job_country].filter(Boolean).join(' ').toLowerCase();
    if (location.includes('remote')) return 'remote';
    return 'onsite';
}

function matchesExperience(text: string, levels: JobExperienceLevel[]): boolean {
    if (!levels.length) return true;
    return levels.some((level) => EXPERIENCE_PATTERNS[level].some((re) => re.test(text)));
}

function matchesEducation(text: string, levels: EducationLevel[]): boolean {
    if (!levels.length) return true;
    return levels.some((level) => EDUCATION_PATTERNS[level].some((re) => re.test(text)));
}

function matchesWorkplace(job: AppJobResult, allowed: JobRemote[]): boolean {
    if (!allowed.length || allowed.length === 3) return true;
    const workplace = inferWorkplace(job);
    if (!workplace) return true;
    return allowed.includes(workplace);
}

function matchesSalary(job: AppJobResult, min: number | null, max: number | null): boolean {
    if (min === null && max === null) return true;
    const period = cleanText(job.compensation_interval ?? null);
    const payMin = annualizedPay(toNumber(job.compensation_min), period);
    const payMax = annualizedPay(toNumber(job.compensation_max), period);

    if (payMin === null && payMax === null) return min === null;

    const low = payMin ?? payMax;
    const high = payMax ?? payMin;
    if (low === null || high === null) return min === null;

    if (min !== null && high < min) return false;
    if (max !== null && low > max) return false;
    return true;
}

function matchesJobType(job: AppJobResult, types: JobType[]): boolean {
    if (!types.length || types.length >= 5) return true;
    const raw = cleanText(job.employment_type ?? null)?.toLowerCase().replace(/\s+/g, '_') ?? '';
    if (!raw) return true;
    const normalized = raw.replace(/-/g, '_');
    return types.some((t) => normalized.includes(t) || t.includes(normalized));
}

export function passesApiJobFilters(job: AppJobResult, input: NormalizedInput): boolean {
    if (input.excludeListingKeys.includes(job.listing_key ?? '')) return false;
    if (input.externalApplyOnly && job.zipapply === true) return false;
    if (input.industryFilter) {
        const industry = cleanText(job.industry_name ?? null)?.toLowerCase() ?? '';
        if (!industry.includes(input.industryFilter.toLowerCase())) return false;
    }
    if (!matchesWorkplace(job, input.jobRemote)) return false;
    if (!matchesJobType(job, input.jobTypes)) return false;
    if (!matchesSalary(job, input.salaryMin, input.salaryMax)) return false;

    const text = [job.name, job.snippet, job.job_description, job.hiring_company?.name]
        .filter(Boolean)
        .join(' ');
    if (!matchesExperience(text, input.jobExperienceLevels)) return false;
    if (input.educationLevels.length && !matchesEducation(text, input.educationLevels)) return false;

    return true;
}

export function passesRecordFilters(record: JobRecord, input: NormalizedInput): boolean {
    if (input.excludeListingKeys.includes(record.listingKey)) return false;
    if (input.externalApplyOnly && record.zipApply === true) return false;
    if (input.industryFilter) {
        const industry = cleanText(record.industry ?? null)?.toLowerCase() ?? '';
        if (!industry.includes(input.industryFilter.toLowerCase())) return false;
    }
    return true;
}

export function apiRemoteParam(jobRemote: JobRemote[]): boolean {
    return jobRemote.length === 1 && jobRemote[0] === 'remote';
}