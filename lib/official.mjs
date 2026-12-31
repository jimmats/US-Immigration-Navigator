/** The only places a link in this app may point. Subdomains are included. */
export const OFFICIAL_DOMAINS = [
  'uscis.gov', 'justice.gov', 'federalregister.gov', 'ecfr.gov', 'uscode.house.gov', 'govinfo.gov',
  'dhs.gov', 'state.gov', 'dol.gov', 'uscourts.gov', 'supremecourt.gov', 'cbp.gov', 'ice.gov',
];

export function isOfficial(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && OFFICIAL_DOMAINS.some(d => hostname === d || hostname.endsWith(`.${d}`));
  } catch { return false; }
}
