"use client";

import React, { createContext, useContext, ReactNode, useMemo } from "react";
import { useJsApiLoader } from "@react-google-maps/api";
import { GoogleMapsProvider } from "@/services/map/GoogleMapsProvider";
import { MapboxProvider } from "@/services/map/MapboxProvider";
import { OSMProvider } from "@/services/map/OSMProvider";
import { HybridLocationProvider } from "@/services/map/HybridLocationProvider";
import { ILocationProvider } from "@/services/map/LocationProvider";

interface MapContextType {
    locationProvider: ILocationProvider;
    isLoaded: boolean;
    loadError: Error | undefined;
}

const MapContext = createContext<MapContextType | undefined>(undefined);

const libraries: ("places" | "geometry")[] = ["places"];

export const MapProvider = ({ children }: { children: ReactNode }) => {
    const hasGoogleKey = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);
    const hasMapboxKey = Boolean(process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN);

    const { isLoaded, loadError } = useJsApiLoader({
        id: "google-map-script",
        googleMapsApiKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "",
        libraries,
        preventGoogleFontsLoading: true,
    });

    const locationProvider = useMemo<ILocationProvider>(() => {
        const google = isLoaded && hasGoogleKey && !loadError ? new GoogleMapsProvider() : null;
        const osm = new OSMProvider();
        const mapbox = hasMapboxKey ? new MapboxProvider() : null;
        return new HybridLocationProvider(google, osm, mapbox);
    }, [isLoaded, hasGoogleKey, hasMapboxKey, loadError]);

    return (
        <MapContext.Provider value={{ locationProvider, isLoaded: hasGoogleKey ? isLoaded : true, loadError }}>
            {children}
        </MapContext.Provider>
    );
};

export const useMapProvider = () => {
    const context = useContext(MapContext);
    if (!context) {
        // Hybrid OSM + Mapbox fallback even outside MapProvider tree
        return {
            locationProvider: new HybridLocationProvider(
                null,
                new OSMProvider(),
                process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN ? new MapboxProvider() : null
            ),
            isLoaded: true,
            loadError: undefined,
        };
    }
    return context;
};
