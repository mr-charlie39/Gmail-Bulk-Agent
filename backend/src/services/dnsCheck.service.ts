import dns from 'dns';

export interface DnsCheckResult {
  domain: string;
  spf: {
    found: boolean;
    record: string | null;
  };
  dmarc: {
    found: boolean;
    record: string | null;
  };
  dkim: {
    found: boolean;
    matchedSelectors: string[];
    selectorsChecked: string[];
  };
  warnings: string[];
}

const COMMON_DKIM_SELECTORS = [
  'google',
  '20230601',
  'selector1',
  'selector2',
  'default',
  'mail',
  'dkim',
  'zoho',
  'k1',
  's1',
  's2',
];

async function withTimeout<T>(promise: Promise<T>, timeoutMs = 2500): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class DnsCheckService {
  public static async checkSenderDomain(fromEmail: string): Promise<DnsCheckResult> {
    const parts = fromEmail.trim().toLowerCase().split('@');
    const domain = parts.length === 2 ? parts[1] : '';

    if (!domain) {
      return {
        domain: '',
        spf: { found: false, record: null },
        dmarc: { found: false, record: null },
        dkim: { found: false, matchedSelectors: [], selectorsChecked: [] },
        warnings: ['Could not extract domain from sender email address.'],
      };
    }

    const warnings: string[] = [];

    // 1. SPF check
    let spfRecord: string | null = null;
    const rootTxt = await withTimeout(dns.promises.resolveTxt(domain));
    if (rootTxt) {
      const flattened = rootTxt.map((chunks) => chunks.join(''));
      spfRecord = flattened.find((txt) => txt.toLowerCase().startsWith('v=spf1')) || null;
    }
    if (!spfRecord) {
      warnings.push(
        `No SPF (v=spf1) TXT record detected for ${domain}. Adding an SPF record helps receiving mail servers verify your sending host.`
      );
    }

    // 2. DMARC check
    let dmarcRecord: string | null = null;
    const dmarcTxt = await withTimeout(dns.promises.resolveTxt(`_dmarc.${domain}`));
    if (dmarcTxt) {
      const flattened = dmarcTxt.map((chunks) => chunks.join(''));
      dmarcRecord = flattened.find((txt) => txt.toLowerCase().startsWith('v=dmarc1')) || null;
    }
    if (!dmarcRecord) {
      warnings.push(
        `No DMARC record detected at _dmarc.${domain}. Publishing at least p=none is recommended for deliverability.`
      );
    }

    // 3. DKIM check across common selectors (TXT or CNAME)
    const matchedSelectors: string[] = [];
    await Promise.all(
      COMMON_DKIM_SELECTORS.map(async (selector) => {
        const fqdn = `${selector}._domainkey.${domain}`;
        const txt = await withTimeout(dns.promises.resolveTxt(fqdn), 2000);
        if (txt && txt.length > 0) {
          const joined = txt.map((c) => c.join('')).join(' ');
          if (joined.toLowerCase().includes('v=dkim1') || joined.toLowerCase().includes('p=')) {
            matchedSelectors.push(selector);
            return;
          }
        }
        const cname = await withTimeout(dns.promises.resolveCname(fqdn), 2000);
        if (cname && cname.length > 0) {
          matchedSelectors.push(selector);
        }
      })
    );

    if (matchedSelectors.length === 0) {
      warnings.push(
        `No DKIM record found under common selectors (${COMMON_DKIM_SELECTORS.slice(0, 5).join(', ')}, etc.) for ${domain}. If your provider uses a custom DKIM selector, you can ignore this warning.`
      );
    }

    return {
      domain,
      spf: {
        found: Boolean(spfRecord),
        record: spfRecord,
      },
      dmarc: {
        found: Boolean(dmarcRecord),
        record: dmarcRecord,
      },
      dkim: {
        found: matchedSelectors.length > 0,
        matchedSelectors,
        selectorsChecked: COMMON_DKIM_SELECTORS,
      },
      warnings,
    };
  }
}
