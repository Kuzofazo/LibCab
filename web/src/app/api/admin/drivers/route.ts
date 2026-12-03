import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { memoryCache } from "@/lib/cache";
import bcrypt from "bcryptjs";

const DRIVERS_CACHE_KEY = "admin_drivers_list";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
};

export async function GET() {
    try {
        const drivers = await prisma.user.findMany({
            where: { role: 'DRIVER' },
            include: {
                driverProfile: {
                    include: {
                        wallet: {
                            select: {
                                id: true,
                                balance: true,
                                currency: true,
                                status: true,
                            }
                        }
                    }
                }
            },
            orderBy: { createdAt: 'desc' }
        });

        console.log("API: Fetched drivers count:", drivers.length);

        const mappedDrivers = drivers.map(d => {
            const dp = d.driverProfile;
            return {
                id: d.id,
                driverProfileId: dp?.id,
                name: d.name || d.email,
                email: d.email,
                phone: d.phone,
                status: dp?.isOnline ? "ONLINE" : "OFFLINE",
                isOnline: Boolean(dp?.isOnline),
                approvalStatus: dp?.approvalStatus || "PENDING",
                rejectionReason: dp?.rejectionReason || null,
                rating: dp?.rating ?? 5.0,
                reviewCount: dp?.reviewCount ?? 0,
                vehicle: `${dp?.vehicleColor || ""} ${dp?.vehicleModel || ""}`.trim() || dp?.vehicleType || "N/A",
                vehicleType: dp?.vehicleType || "Car",
                vehicleModel: dp?.vehicleModel || "Standard Vehicle",
                vehicleColor: dp?.vehicleColor || "",
                licensePlate: dp?.licensePlate || "N/A",
                driverLicense: dp?.driverLicense || null,
                joinedDate: new Date(d.createdAt).toLocaleDateString(),
                createdAt: d.createdAt,
                lastPing: dp?.lastPing || null,
                currentLat: dp?.currentLat || null,
                currentLng: dp?.currentLng || null,
                walletBalance: dp?.wallet ? Number(dp.wallet.balance) : 0,
                walletCurrency: dp?.wallet?.currency || "LRD",
                walletStatus: dp?.wallet?.status || "ACTIVE",
                totalTrips: 0,
                earningsToday: 0
            };
        });

        memoryCache.set(DRIVERS_CACHE_KEY, mappedDrivers, 5);

        return NextResponse.json(mappedDrivers, { headers: NO_CACHE_HEADERS });
    } catch (error) {
        console.error("Fetch drivers error", error);
        return NextResponse.json({ error: "Failed to fetch drivers" }, { status: 500, headers: NO_CACHE_HEADERS });
    }
}

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const {
            name, email, phone, vehicle, licensePlate,
            driverLicense, issuedDate, expiryDate, dob, pob, country
        } = body;

        if (!name || !email || !phone) {
            return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
        }

        const existing = await prisma.user.findUnique({ where: { email } });
        if (existing) {
            return NextResponse.json({ error: "User with this email already exists" }, { status: 400 });
        }

        const hashedPassword = await bcrypt.hash("Driver123!", 10);

        const newDriver = await prisma.user.create({
            data: {
                name,
                email,
                phone,
                password: hashedPassword,
                role: "DRIVER",
                driverProfile: {
                    create: {
                        vehicleModel: vehicle,
                        licensePlate,
                        driverLicense,
                        licenseIssued: issuedDate ? new Date(issuedDate) : null,
                        licenseExpiry: expiryDate ? new Date(expiryDate) : null,
                        dob: dob ? new Date(dob) : null,
                        pob,
                        country,
                        isOnline: false,
                        rating: 5.0
                    }
                }
            },
            include: {
                driverProfile: true
            }
        });

        memoryCache.invalidate(DRIVERS_CACHE_KEY);

        return NextResponse.json(newDriver);
    } catch (error) {
        console.error("Create driver error", error);
        return NextResponse.json({ error: "Failed to create driver" }, { status: 500 });
    }
}

