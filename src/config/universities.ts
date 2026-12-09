export interface UniversityConfig {
  id: string;
  name: string;
  shortName: string;
  url: string;
  service: string;
}

/**
 * Approved university Moodle allowlist (prevents SSRF by never accepting arbitrary host URLs).
 */
export const DEFAULT_UNIVERSITIES: Record<string, UniversityConfig> = {
  susl: {
    id: 'susl',
    name: 'Sabaragamuwa University of Sri Lanka',
    shortName: 'SUSL',
    url: 'https://lms.sab.ac.lk',
    service: 'moodle_mobile_app',
  },
  uom: {
    id: 'uom',
    name: 'University of Moratuwa',
    shortName: 'UoM',
    url: 'https://online.uom.lk',
    service: 'moodle_mobile_app',
  },
  ucsc: {
    id: 'ucsc',
    name: 'University of Colombo School of Computing',
    shortName: 'UCSC',
    url: 'https://ugvle.ucsc.cmb.ac.lk',
    service: 'moodle_mobile_app',
  },
  pdn: {
    id: 'pdn',
    name: 'University of Peradeniya',
    shortName: 'UoP',
    url: 'https://feels.pdn.ac.lk',
    service: 'moodle_mobile_app',
  },
  sjp: {
    id: 'sjp',
    name: 'University of Sri Jayewardenepura',
    shortName: 'USJ',
    url: 'https://lms.sjp.ac.lk',
    service: 'moodle_mobile_app',
  },
  kln: {
    id: 'kln',
    name: 'University of Kelaniya',
    shortName: 'UoK',
    url: 'https://cal.kln.ac.lk',
    service: 'moodle_mobile_app',
  },
  ruh: {
    id: 'ruh',
    name: 'University of Ruhuna',
    shortName: 'UoR',
    url: 'https://lms.ruh.ac.lk',
    service: 'moodle_mobile_app',
  },
  wyb: {
    id: 'wyb',
    name: 'Wayamba University of Sri Lanka',
    shortName: 'WUSL',
    url: 'https://lms.wyb.ac.lk',
    service: 'moodle_mobile_app',
  },
  uwu: {
    id: 'uwu',
    name: 'Uva Wellassa University',
    shortName: 'UWU',
    url: 'https://lms.uwu.ac.lk',
    service: 'moodle_mobile_app',
  },
  rjt: {
    id: 'rjt',
    name: 'Rajarata University of Sri Lanka',
    shortName: 'RUSL',
    url: 'https://lms.rjt.ac.lk',
    service: 'moodle_mobile_app',
  },
};

function loadExtraUniversities(): Record<string, UniversityConfig> {
  const raw = process.env.EXTRA_UNIVERSITIES_JSON;
  if (!raw || !raw.trim()) return {};

  const parsed = JSON.parse(raw) as UniversityConfig[];
  const extra: Record<string, UniversityConfig> = {};
  for (const item of parsed) {
    if (!item?.id || !item?.url || !item.url.startsWith('https://')) {
      throw new Error('EXTRA_UNIVERSITIES_JSON entries must have id and an https:// url.');
    }
    const id = item.id.trim().toLowerCase();
    extra[id] = {
      id,
      name: item.name || id.toUpperCase(),
      shortName: item.shortName || id.toUpperCase(),
      url: item.url.replace(/\/+$/, ''),
      service: item.service || 'moodle_mobile_app',
    };
  }
  return extra;
}

export const UNIVERSITIES: Record<string, UniversityConfig> = {
  ...DEFAULT_UNIVERSITIES,
  ...loadExtraUniversities(),
};

export function getUniversity(uniId: string): UniversityConfig | undefined {
  return UNIVERSITIES[uniId.trim().toLowerCase()];
}

export function listUniversities(): UniversityConfig[] {
  return Object.values(UNIVERSITIES);
}
