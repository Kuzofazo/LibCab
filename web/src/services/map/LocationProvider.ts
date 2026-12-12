export interface AutocompletePrediction {
    description: string;
    placeId: string;
    lat?: number;
    lng?: number;
    source?: "Google" | "OSM" | "Mapbox" | "Liberia";
}

export interface Coordinates {
    lat: number;
    lng: number;
}

export interface ILocationProvider {
    autocomplete(query: string): Promise<AutocompletePrediction[]>;
    geocode(address: string): Promise<Coordinates | null>;
    reverseGeocode(lat: number, lng: number): Promise<string | null>;
}
