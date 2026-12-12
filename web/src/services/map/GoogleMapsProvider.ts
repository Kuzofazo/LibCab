import { ILocationProvider, AutocompletePrediction, Coordinates } from "./LocationProvider";
import { isWithinLiberiaBounds } from "@/lib/liberiaLandmarks";

export class GoogleMapsProvider implements ILocationProvider {
    private autocompleteService: google.maps.places.AutocompleteService | null = null;
    private geocoder: google.maps.Geocoder | null = null;

    private init() {
        if (typeof window !== "undefined" && window.google?.maps) {
            if (!this.autocompleteService && window.google.maps.places?.AutocompleteService) {
                this.autocompleteService = new window.google.maps.places.AutocompleteService();
            }
            if (!this.geocoder && window.google.maps.Geocoder) {
                this.geocoder = new window.google.maps.Geocoder();
            }
        }
    }

    async autocomplete(query: string): Promise<AutocompletePrediction[]> {
        this.init();
        if (!this.autocompleteService || !query || query.trim().length < 2) return [];

        return new Promise((resolve) => {
            try {
                this.autocompleteService?.getPlacePredictions(
                    { input: query, componentRestrictions: { country: "lr" } },
                    (predictions, status) => {
                        if (status !== "OK" || !predictions) {
                            resolve([]);
                            return;
                        }
                        resolve(
                            predictions.map((p) => ({
                                description: p.description,
                                placeId: p.place_id,
                                source: "Google" as const,
                            }))
                        );
                    }
                );
            } catch {
                resolve([]);
            }
        });
    }

    async geocode(address: string): Promise<Coordinates | null> {
        this.init();
        if (!this.geocoder || !address || address.trim().length < 2) return null;

        const searchQuery = address.toLowerCase().includes("liberia") ? address : `${address}, Liberia`;
        return new Promise((resolve) => {
            try {
                this.geocoder?.geocode(
                    { address: searchQuery, componentRestrictions: { country: "LR" } },
                    (results, status) => {
                        if (status !== "OK" || !results || !results[0]) {
                            resolve(null);
                            return;
                        }
                        const location = results[0].geometry.location;
                        const lat = location.lat();
                        const lng = location.lng();
                        // Reject generic country-center hits unless tightly bounded
                        if (!isWithinLiberiaBounds(lat, lng)) {
                            resolve(null);
                            return;
                        }
                        resolve({ lat, lng });
                    }
                );
            } catch {
                resolve(null);
            }
        });
    }

    async reverseGeocode(lat: number, lng: number): Promise<string | null> {
        this.init();
        if (!this.geocoder) return null;

        return new Promise((resolve) => {
            try {
                this.geocoder?.geocode({ location: { lat, lng } }, (results, status) => {
                    if (status !== "OK" || !results || !results[0]) {
                        resolve(null);
                        return;
                    }
                    resolve(results[0].formatted_address || null);
                });
            } catch {
                resolve(null);
            }
        });
    }
}
