"use client";

import React, { useState, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import { 
    Users, 
    ArrowUpRight, 
    Clock,
    Car,
    Phone,
    Star,
    Wallet,
    Navigation,
    CheckCircle2,
    ShieldAlert
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import WeatherAlertWidget from "@/components/WeatherAlertWidget";

export default function AdminDashboard() {
    const [statsData, setStatsData] = useState<any>(null);
    const [recentRides, setRecentRides] = useState<any[]>([]);
    const [drivers, setDrivers] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    const getAuthHeaders = useCallback((): HeadersInit => {
        const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    const fetchDashboardData = useCallback(async () => {
        try {
            const headers = getAuthHeaders();
            const [statsRes, ridesRes, driversRes] = await Promise.allSettled([
                fetch(`/api/admin/stats?_t=${Date.now()}`, { cache: "no-store", headers }),
                fetch(`/api/admin/recent-rides?_t=${Date.now()}`, { cache: "no-store", headers }),
                fetch(`/api/admin/drivers?_t=${Date.now()}`, { cache: "no-store", headers }),
            ]);

            if (statsRes.status === "fulfilled" && statsRes.value.ok) {
                const stats = await statsRes.value.json();
                if (stats && !stats.error) setStatsData(stats);
            }

            if (ridesRes.status === "fulfilled" && ridesRes.value.ok) {
                const rides = await ridesRes.value.json();
                if (Array.isArray(rides)) setRecentRides(rides);
            }

            if (driversRes.status === "fulfilled" && driversRes.value.ok) {
                const drvList = await driversRes.value.json();
                if (Array.isArray(drvList)) setDrivers(drvList);
            }
        } catch {
            // Silently handle transient polling interruptions during server reload
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        fetchDashboardData();

        let sse: EventSource | null = null;
        try {
            sse = new EventSource("/api/rides/stream");
            sse.onmessage = (event) => {
                try {
                    const payload = JSON.parse(event.data);
                    if ([
                        "RIDE_REQUESTED",
                        "RIDE_CANCELLED",
                        "RIDE_ACCEPTED",
                        "DRIVER_ASSIGNED",
                        "DRIVER_ARRIVED",
                        "RIDE_STARTED",
                        "RIDE_COMPLETED",
                        "RIDE_UPDATED",
                        "DRIVER_ONLINE",
                        "DRIVER_OFFLINE",
                        "NEW_DRIVER_SIGNUP",
                        "DRIVER_APPROVAL_UPDATED",
                        "WALLET_UPDATED"
                    ].includes(payload.type)) {
                        fetchDashboardData();
                    }
                } catch {}
            };
        } catch {}

        const interval = setInterval(fetchDashboardData, 15000);
        return () => {
            clearInterval(interval);
            if (sse) sse.close();
        };
    }, [fetchDashboardData]);

    const onlineDrivers = drivers.filter((d) => d.status === "ONLINE" || d.isOnline);
    const totalDriversCount = statsData?.totalDrivers ?? drivers.length;

    return (
        <div className="space-y-10 animate-in fade-in duration-200">
            {/* Weather Alert & 2-Day Mobility Forecast — Dashboard Only */}
            <WeatherAlertWidget variant="admin" />
            
            {/* Top Stat Cards - Live Platform Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
                {[
                    { label: "Total Registered Drivers", value: totalDriversCount, icon: Car, bg: "bg-[#000000]", href: "/admin/users" },
                    { label: "Online Active Drivers", value: statsData?.activeDrivers ?? onlineDrivers.length, icon: Navigation, bg: "bg-[#000000]", href: "/admin/fleet" },
                    { label: "Pending Ride Requests", value: statsData?.pendingRides ?? 0, icon: Clock, bg: "bg-[#000000]", href: "/admin/dispatch" },
                    { label: "Total Platform Users", value: statsData?.totalUsers ?? 0, icon: Users, bg: "bg-[#000000]", href: "/admin/users" },
                ].map((stat, i) => (
                    <Link key={i} href={stat.href}>
                        <motion.div 
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.05 }}
                            className={cn("p-5 sm:p-6 rounded-3xl sm:rounded-[2rem] text-[#ffffff] relative overflow-hidden group hover:scale-[1.02] transition-all cursor-pointer shadow-2xl shadow-black/40 border border-white/10 h-full", stat.bg)}
                        >
                            {/* Subtle decorative circle */}
                            <div className="absolute -top-4 -right-4 w-24 h-24 bg-white/10 rounded-full blur-2xl group-hover:bg-white/20 transition-all" />
                            
                            <div className="flex justify-between items-start gap-3 mb-5 relative z-10">
                                <div className="min-w-0">
                                    <p className="text-xs font-black uppercase tracking-wider text-[#ffffff] mb-2">{stat.label}</p>
                                    {loading ? (
                                        <div className="h-11 w-20 bg-white/20 rounded-xl animate-pulse mt-1" />
                                    ) : (
                                        <h3 className="text-3xl sm:text-4xl xl:text-5xl font-black tracking-tight text-[#ffffff] tabular-nums">{stat.value ?? "—"}</h3>
                                    )}
                                </div>
                                <div className="w-11 h-11 bg-white/15 rounded-2xl flex items-center justify-center backdrop-blur-md border border-white/20 shrink-0">
                                    <stat.icon size={20} className="text-[#ffffff]" />
                                </div>
                            </div>
                            <div className="flex items-center justify-between mt-4 relative z-10">
                                <p className="text-[10px] font-black text-[#ffffff]/90 uppercase tracking-widest">Updated Real-Time</p>
                                <div className="w-7 h-7 bg-white/15 rounded-full flex items-center justify-center group-hover:bg-white/30 transition-all border border-white/10 shrink-0">
                                    <ArrowUpRight size={14} className="text-[#ffffff]" />
                                </div>
                            </div>
                        </motion.div>
                    </Link>
                ))}
            </div>

            {/* Drivers Directory Section */}
            <div className="bg-white rounded-3xl sm:rounded-[2.25rem] p-5 sm:p-7 border border-slate-200/50 shadow-xl shadow-slate-200/20">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                    <div>
                        <h3 className="text-xl font-black text-[#042a22] tracking-tight flex items-center gap-2">
                            <Car size={22} className="text-emerald-600" />
                            Drivers Overview &amp; Live Details
                        </h3>
                        <p className="text-xs font-bold text-slate-400 mt-1 uppercase tracking-widest">
                            Registered fleet · Vehicle specs · Approval · Wallet balances
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Link href="/admin/wallets" className="px-4 py-2 bg-emerald-50 text-emerald-800 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-emerald-600 hover:text-white transition-all border border-emerald-200">
                            Manage Wallets
                        </Link>
                        <Link href="/admin/driver-signups" className="px-4 py-2 bg-slate-50 text-[#042a22] rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-[#042a22] hover:text-white transition-all border border-slate-200">
                            Driver Sign-Ups
                        </Link>
                    </div>
                </div>

                {loading ? (
                    <div className="py-12 text-center text-slate-400 text-xs font-bold uppercase tracking-widest">
                        Loading driver profiles...
                    </div>
                ) : drivers.length === 0 ? (
                    <div className="py-12 text-center bg-slate-50 rounded-3xl border border-slate-100">
                        <Car size={28} className="mx-auto text-slate-300 mb-2" />
                        <p className="text-sm font-bold text-slate-500">No registered drivers found yet.</p>
                    </div>
                ) : (
                    <>
                        <div className="md:hidden space-y-3">
                            {drivers.slice(0, 12).map((d) => (
                                <div key={`mob-${d.id}`} className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-9 h-9 rounded-xl bg-[#042a22] text-white flex items-center justify-center font-black text-xs shrink-0">
                                                {(d.name || d.email || "D").charAt(0).toUpperCase()}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="font-black text-slate-900 text-sm truncate">{d.name || "Driver"}</p>
                                                <p className="text-[11px] text-slate-500 font-semibold truncate">{d.phone || d.email || "No Contact"}</p>
                                            </div>
                                        </div>
                                        <span className={`shrink-0 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                            d.status === "ONLINE" ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"
                                        }`}>
                                            {d.status === "ONLINE" ? "Online" : "Offline"}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-slate-200/60">
                                        <span className="font-bold text-slate-700 truncate">
                                            {d.vehicle || d.vehicleModel || "Vehicle"} · {d.licensePlate || "No Plate"}
                                        </span>
                                        <span className="font-black text-emerald-700 shrink-0">
                                            {Number(d.walletBalance ?? 0).toFixed(2)} {d.walletCurrency || "LRD"}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-widest">
                                    <th className="py-3 pr-4">Driver</th>
                                    <th className="py-3 pr-4">Contact</th>
                                    <th className="py-3 pr-4">Vehicle &amp; Plate</th>
                                    <th className="py-3 pr-4">Status &amp; Approval</th>
                                    <th className="py-3 pr-4">Rating</th>
                                    <th className="py-3 text-right">Wallet Balance</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-xs">
                                {drivers.slice(0, 12).map((d) => (
                                    <tr key={d.id} className="hover:bg-slate-50/70 transition-colors">
                                        <td className="py-3.5 pr-4">
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-2xl bg-[#042a22] text-white flex items-center justify-center font-black text-xs shrink-0">
                                                    {(d.name || d.email || "D").charAt(0).toUpperCase()}
                                                </div>
                                                <div>
                                                    <p className="font-black text-slate-900 text-sm">{d.name || "Driver"}</p>
                                                    <p className="text-[10px] text-slate-400 font-semibold">{d.email}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="py-3.5 pr-4 font-semibold text-slate-700">
                                            <span className="inline-flex items-center gap-1">
                                                <Phone size={12} className="text-slate-400" />
                                                {d.phone || "No phone"}
                                            </span>
                                        </td>
                                        <td className="py-3.5 pr-4">
                                            <p className="font-bold text-slate-800">{d.vehicle || d.vehicleModel || "Standard Vehicle"}</p>
                                            <span className="inline-block mt-0.5 font-mono text-[10px] font-black bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md">
                                                {d.licensePlate || "No Plate"} • {d.vehicleType || "Car"}
                                            </span>
                                        </td>
                                        <td className="py-3.5 pr-4">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                                    d.status === "ONLINE"
                                                        ? "bg-emerald-100 text-emerald-700"
                                                        : "bg-slate-100 text-slate-600"
                                                }`}>
                                                    {d.status === "ONLINE" ? "● Online" : "Offline"}
                                                </span>
                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                                    d.approvalStatus === "APPROVED"
                                                        ? "bg-blue-50 text-blue-700"
                                                        : d.approvalStatus === "REJECTED"
                                                            ? "bg-red-50 text-red-700"
                                                            : "bg-amber-50 text-amber-700"
                                                }`}>
                                                    {d.approvalStatus || "PENDING"}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="py-3.5 pr-4 font-bold text-amber-600">
                                            <span className="inline-flex items-center gap-1">
                                                <Star size={12} className="fill-amber-400 text-amber-500" />
                                                {Number(d.rating ?? 5.0).toFixed(1)}
                                            </span>
                                        </td>
                                        <td className="py-3.5 text-right font-black text-slate-900">
                                            <span className="inline-flex items-center gap-1">
                                                <Wallet size={12} className="text-emerald-600" />
                                                {Number(d.walletBalance ?? 0).toFixed(2)} {d.walletCurrency || "LRD"}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        </div>
                    </>
                )}
            </div>

            {/* Main Content Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
                
                {/* Left: Observations (Live Trip Monitoring) */}
                <div className="lg:col-span-7 space-y-6 lg:space-y-8">
                    <div className="bg-white rounded-3xl sm:rounded-[2.25rem] p-5 sm:p-7 border border-slate-200/50 shadow-xl shadow-slate-200/20 relative overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                            <div>
                                <h3 className="text-lg sm:text-xl font-black text-[#042a22] tracking-tight">Recent Rides &amp; Dispatch</h3>
                                <p className="text-xs font-bold text-slate-400 mt-1 uppercase tracking-widest">Live trip and driver assignments</p>
                            </div>
                            <Link href="/admin/dispatch" className="px-4 sm:px-6 py-2.5 bg-slate-50 rounded-2xl text-[10px] font-black text-[#042a22] uppercase tracking-widest hover:bg-[#042a22] hover:text-white transition-all border border-slate-100 shrink-0">View Dispatch</Link>
                        </div>

                        <div className="space-y-3.5">
                            {recentRides.length === 0 ? (
                                <p className="text-sm text-slate-400 font-bold text-center py-8">No recent rides recorded yet.</p>
                            ) : recentRides.map((ride, idx) => (
                                <motion.div 
                                    key={ride.id || idx} 
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    transition={{ delay: idx * 0.05 }}
                                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 p-4 sm:p-5 rounded-2xl sm:rounded-[1.75rem] border border-slate-100 hover:border-emerald-100 transition-all group bg-slate-50/40 hover:bg-white hover:shadow-lg hover:shadow-emerald-900/5"
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2 flex-wrap mb-1">
                                            <h4 className="text-sm font-black text-[#042a22] truncate tracking-tight">
                                                {ride.rider?.name || ride.guestName || "Passenger"}
                                            </h4>
                                            {ride.driver?.user?.name && (
                                                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                    Driver: {ride.driver.user.name}
                                                    {ride.driver.licensePlate ? ` (${ride.driver.licensePlate})` : ""}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-slate-500 font-semibold truncate">
                                            {ride.originAddress} → {ride.destAddress}
                                        </p>
                                        {(ride.driverCancellationRemark || Number(ride.walletRefundAmount || 0) > 0) && (
                                            <p className="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200/70 px-2.5 py-1 rounded-xl font-semibold mt-1.5">
                                                {ride.driverCancellationRemark ? `Remark: "${ride.driverCancellationRemark}"` : "Driver deposit refunded"}
                                                {Number(ride.walletRefundAmount || 0) > 0 ? ` · Refunded +${Number(ride.walletRefundAmount).toFixed(0)} LRD` : ""}
                                            </p>
                                        )}
                                        <div className="flex items-center gap-2 mt-1">
                                            <Clock size={10} className="text-slate-400" />
                                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                                                {new Date(ride.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                {ride.fare ? ` · $${Number(ride.fare).toFixed(2)}` : ""}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="self-start sm:self-center px-3.5 py-1.5 bg-white rounded-xl text-[10px] font-black text-[#042a22] uppercase tracking-widest border border-slate-100 shadow-sm shrink-0">
                                        {String(ride.status || "ACTIVE").replace(/_/g, " ")}
                                    </div>
                                </motion.div>
                            ))}
                        </div>
                    </div>

                    {/* Active Terminals - Live Fleet Readiness */}
                    <div className="bg-[#042a22] rounded-3xl sm:rounded-[2.25rem] p-5 sm:p-7 text-white shadow-2xl shadow-emerald-950/20 relative overflow-hidden group">
                        <div className="absolute top-0 right-0 -mr-20 -mt-20 w-64 h-64 bg-white/5 rounded-full blur-3xl group-hover:bg-white/10 transition-all duration-700" />
                        
                        <div className="flex items-center justify-between mb-6 relative z-10">
                            <h3 className="text-lg sm:text-xl font-black tracking-tight">Fleet Availability</h3>
                            <Link href="/admin/fleet" className="text-[10px] font-black text-white/60 uppercase tracking-widest hover:text-white transition-colors">Live Map →</Link>
                        </div>
                        <div className="space-y-6 relative z-10">
                            <div>
                                <div className="flex flex-wrap items-end gap-3 mb-4">
                                    <p className="text-4xl sm:text-5xl font-black">{totalDriversCount}</p>
                                    <p className="text-[11px] font-black text-white/40 uppercase tracking-[0.2em] mb-1.5">Total Registered Drivers</p>
                                </div>
                                <div className="w-full h-4 bg-white/10 rounded-full overflow-hidden p-1">
                                    <motion.div 
                                        initial={{ width: 0 }}
                                        animate={{ width: `${totalDriversCount > 0 ? Math.min(100, Math.round((onlineDrivers.length / totalDriversCount) * 100)) : 0}%` }}
                                        transition={{ duration: 0.8, ease: "easeOut" }}
                                        className="h-full bg-emerald-400 rounded-full" 
                                    />
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3 sm:gap-5">
                                <div className="p-4 sm:p-5 bg-white/5 rounded-2xl border border-white/5 hover:bg-white/10 transition-all">
                                    <div className="flex items-center gap-2 mb-1.5">
                                        <div className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
                                        <p className="text-[10px] font-black text-white/40 uppercase tracking-widest">Online</p>
                                    </div>
                                    <p className="text-2xl sm:text-3xl font-black">{onlineDrivers.length}</p>
                                </div>
                                <div className="p-4 sm:p-5 bg-white/5 rounded-2xl border border-white/5 hover:bg-white/10 transition-all">
                                    <div className="flex items-center gap-2 mb-1.5">
                                        <div className="w-2 h-2 bg-white/20 rounded-full" />
                                        <p className="text-[10px] font-black text-white/40 uppercase tracking-widest">Offline</p>
                                    </div>
                                    <p className="text-2xl sm:text-3xl font-black text-white/60">{Math.max(0, totalDriversCount - onlineDrivers.length)}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Right: Live Driver Status Roster */}
                <div className="lg:col-span-5 space-y-6 lg:space-y-8">
                    <div className="bg-white rounded-3xl sm:rounded-[2.25rem] p-5 sm:p-7 border border-slate-200/50 shadow-xl shadow-slate-200/20 flex flex-col min-h-0">
                        <div className="flex items-center justify-between mb-8">
                            <h3 className="text-xl font-black text-[#042a22] tracking-tight">Fleet Roster</h3>
                            <Link href="/admin/users" className="text-[10px] font-black text-emerald-600 uppercase tracking-widest hover:underline">Manage Drivers</Link>
                        </div>

                        <div className="space-y-4">
                            {drivers.length === 0 ? (
                                <div className="p-6 bg-slate-50 rounded-2xl border border-slate-100 text-center text-xs font-bold text-slate-400">
                                    No drivers registered yet.
                                </div>
                            ) : drivers.slice(0, 6).map((drv, i) => (
                                <div key={drv.id || i} className="flex items-center justify-between p-4 rounded-2xl bg-slate-50/70 border border-slate-100 hover:bg-white hover:shadow-sm transition-all">
                                    <div className="flex items-center gap-3.5 min-w-0">
                                        <div className="relative shrink-0">
                                            <div className="w-11 h-11 bg-[#042a22] text-white rounded-full flex items-center justify-center text-xs font-black shadow-sm">
                                                {(drv.name || "D").charAt(0).toUpperCase()}
                                            </div>
                                            {drv.status === "ONLINE" && (
                                                <div className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 rounded-full border-2 border-white shadow-sm" />
                                            )}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-sm font-black text-[#042a22] truncate">{drv.name || "Driver"}</p>
                                            <p className="text-[10px] font-bold text-slate-400 truncate">
                                                {drv.vehicle || drv.vehicleModel || "Vehicle"} · {drv.licensePlate || "No Plate"}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0 ml-2">
                                        <div className={cn("px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-widest inline-block", drv.status === "ONLINE" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                                            {drv.status === "ONLINE" ? "Online" : "Offline"}
                                        </div>
                                        <p className="text-[10px] font-black text-slate-600 mt-1">
                                            {Number(drv.walletBalance ?? 0).toFixed(0)} {drv.walletCurrency || "LRD"}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-slate-500">
                            <span className="flex items-center gap-1.5">
                                <CheckCircle2 size={14} className="text-emerald-600" />
                                Approved: {statsData?.approvedDrivers ?? drivers.filter(d => d.approvalStatus === "APPROVED").length}
                            </span>
                            <span className="flex items-center gap-1.5">
                                <ShieldAlert size={14} className="text-amber-500" />
                                Pending: {drivers.filter(d => d.approvalStatus === "PENDING").length}
                            </span>
                        </div>
                    </div>
                </div>

            </div>
        </div>
    );
}
