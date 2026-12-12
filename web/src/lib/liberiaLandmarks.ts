export interface LiberiaLandmark {
    id: string;
    name: string;
    area: string;
    lat: number;
    lng: number;
    keywords: string[];
}

export const LIBERIA_LANDMARKS: LiberiaLandmark[] = [
    { id: "lr-broad-street", name: "Broad Street, Central Monrovia", area: "Monrovia", lat: 6.3156, lng: -10.8074, keywords: ["broad street", "central monrovia", "downtown", "monrovia"] },
    { id: "lr-waterside", name: "Waterside General Market, Monrovia", area: "Monrovia", lat: 6.3212, lng: -10.8065, keywords: ["waterside", "general market"] },
    { id: "lr-mamba-point", name: "Mamba Point, Monrovia", area: "Mamba Point", lat: 6.3106, lng: -10.8147, keywords: ["mamba point", "rlj", "embassy"] },
    { id: "lr-capitol-hill", name: "Capitol Hill / University of Liberia, Monrovia", area: "Capitol Hill", lat: 6.3069, lng: -10.7972, keywords: ["capitol hill", "university of liberia", "ul"] },
    { id: "lr-sinkor", name: "Tubman Boulevard, Sinkor, Monrovia", area: "Sinkor", lat: 6.2983, lng: -10.7797, keywords: ["sinkor", "tubman boulevard", "tubman blvd", "9th street", "12th street", "14th street", "20th street"] },
    { id: "lr-jfk", name: "JFK Medical Center, Sinkor, Monrovia", area: "Sinkor", lat: 6.2942, lng: -10.7712, keywords: ["jfk", "john f kennedy", "jfk hospital"] },
    { id: "lr-spriggs-payne", name: "Spriggs Payne Airport (Airfield), Sinkor", area: "Airfield", lat: 6.2891, lng: -10.7587, keywords: ["airfield", "air field", "spriggs payne", "james spriggs payne"] },
    { id: "lr-matadi", name: "Matadi Estate, Sinkor, Monrovia", area: "Matadi", lat: 6.2907, lng: -10.7519, keywords: ["matadi", "matadi estate"] },
    { id: "lr-congo-town", name: "Congo Town, Tubman Blvd, Greater Monrovia", area: "Congo Town", lat: 6.2825, lng: -10.7429, keywords: ["congo town", "old road", "congo town back road"] },
    { id: "lr-old-road", name: "Old Road, Sinkor / Congo Town", area: "Old Road", lat: 6.2848, lng: -10.7510, keywords: ["old road", "chugbor"] },
    { id: "lr-elwa", name: "ELWA Junction, Paynesville", area: "ELWA", lat: 6.2598, lng: -10.7067, keywords: ["elwa", "elwa junction", "elwa hospital"] },
    { id: "lr-paynesville", name: "Paynesville City Center", area: "Paynesville", lat: 6.2762, lng: -10.7042, keywords: ["paynesville"] },
    { id: "lr-red-light", name: "Red Light Market, Paynesville", area: "Red Light", lat: 6.2952, lng: -10.6908, keywords: ["red light", "redlight", "gobachop", "omega"] },
    { id: "lr-skd", name: "SKD Boulevard, Paynesville", area: "SKD Boulevard", lat: 6.2836, lng: -10.7131, keywords: ["skd", "skd boulevard", "samuel kanyon doe"] },
    { id: "lr-gsa-road", name: "GSA Road, Paynesville", area: "GSA Road", lat: 6.2712, lng: -10.6945, keywords: ["gsa", "gsa road"] },
    { id: "lr-duport", name: "Duport Road Junction, Paynesville", area: "Duport Road", lat: 6.2654, lng: -10.6921, keywords: ["duport", "duport road"] },
    { id: "lr-gardnersville", name: "Gardnersville / Freeport Corridor, Monrovia", area: "Gardnersville", lat: 6.3422, lng: -10.7458, keywords: ["gardnersville", "freeport", "somalia drive", "japan freeway", "chocolate city"] },
    { id: "lr-barnersville", name: "Barnersville Estate, Gardnersville", area: "Barnersville", lat: 6.3602, lng: -10.7378, keywords: ["barnersville"] },
    { id: "lr-clara-town", name: "Clara Town, Bushrod Island", area: "Clara Town", lat: 6.3321, lng: -10.7991, keywords: ["clara town", "bushrod island", "doe community"] },
    { id: "lr-logan-town", name: "Logan Town, Bushrod Island", area: "Logan Town", lat: 6.3489, lng: -10.7955, keywords: ["logan town"] },
    { id: "lr-new-kru-town", name: "New Kru Town, Bushrod Island", area: "New Kru Town", lat: 6.3694, lng: -10.7952, keywords: ["new kru town", "kru town", "point four", "st paul bridge"] },
    { id: "lr-duala", name: "Duala Market, Bushrod Island", area: "Duala", lat: 6.3748, lng: -10.7931, keywords: ["duala", "duala market"] },
    { id: "lr-caldwell", name: "Caldwell Township, Montserrado", area: "Caldwell", lat: 6.3910, lng: -10.7795, keywords: ["caldwell"] },
    { id: "lr-brewerville", name: "Brewerville / VOA Corridor, Montserrado", area: "Brewerville", lat: 6.4258, lng: -10.7852, keywords: ["brewerville", "voa", "virginia"] },
    { id: "lr-west-point", name: "West Point Township, Monrovia", area: "West Point", lat: 6.3264, lng: -10.8091, keywords: ["west point"] },
    { id: "lr-ria", name: "Roberts International Airport (RIA), Harbel", area: "Harbel / RIA", lat: 6.2339, lng: -10.3623, keywords: ["ria", "roberts international", "robertsfield", "harbel"] },
    { id: "lr-kakata", name: "Kakata City, Margibi County", area: "Kakata", lat: 6.5310, lng: -10.3537, keywords: ["kakata", "margibi"] },
    { id: "lr-buchanan", name: "Buchanan City, Grand Bassa County", area: "Buchanan", lat: 5.8808, lng: -10.0467, keywords: ["buchanan", "grand bassa"] },
    { id: "lr-gbarnga", name: "Gbarnga City, Bong County", area: "Gbarnga", lat: 6.9956, lng: -9.4722, keywords: ["gbarnga", "bong"] },
];

export function isWithinLiberiaBounds(lat: number, lng: number): boolean {
    return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 4.2 && lat <= 8.7 && lng >= -11.6 && lng <= -7.2;
}

export function matchLiberiaLandmarks(query: string, limit = 5): LiberiaLandmark[] {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const scored: { landmark: LiberiaLandmark; score: number }[] = [];
    for (const lm of LIBERIA_LANDMARKS) {
        let score = 0;
        if (lm.keywords.some((k) => k === q || q.includes(k))) score += 3;
        if (lm.name.toLowerCase().includes(q) || lm.area.toLowerCase().includes(q)) score += 2;
        if (lm.keywords.some((k) => k.startsWith(q))) score += 1;
        if (score > 0) scored.push({ landmark: lm, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.landmark);
}

export function findNearestLandmarkLabel(lat: number, lng: number): string | null {
    if (!isWithinLiberiaBounds(lat, lng)) return null;
    let best: LiberiaLandmark | null = null;
    let bestDist = Infinity;
    for (const lm of LIBERIA_LANDMARKS) {
        const dLat = lm.lat - lat;
        const dLng = lm.lng - lng;
        const distSq = dLat * dLat + dLng * dLng;
        if (distSq < bestDist) {
            bestDist = distSq;
            best = lm;
        }
    }
    // ~0.045 deg ~ 5km radius
    if (best && bestDist < 0.0025) {
        return `Near ${best.area}, Monrovia`;
    }
    return best ? `${best.area}, Liberia` : null;
}
