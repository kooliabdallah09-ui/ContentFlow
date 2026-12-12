// Spy prices in credits, shared by the server (charging) and the screen.
// Our cost: a scan is about $0.35-0.60 (Apify + Claude, breakdown of #1
// included), an extra breakdown about $0.05-0.10. 1 credit is about $0.024.
export const SPY_SCAN_CR = 25
export const SPY_BREAKDOWN_CR = 5

// A scan where some platforms didn't answer gives back their share.
export const platformShare = (platforms: number) => Math.floor(SPY_SCAN_CR / Math.max(1, platforms))
