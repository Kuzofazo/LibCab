"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
    AlertTriangle,
    MessageSquare,
    Wallet,
    RefreshCcw,
    Search,
    User,
    Car,
    Clock,
    CheckCircle2,
    MapPin,
    Navigation,
    ArrowLeft,
} from "lucide-react";

interface CancellationItem {
    id: string;
    bookingReference: string;
    status: string;
    originAddress: string;
    destAddress: string;
    fare: number;
    passengerName: string;
    passengerPhone?: string | null;
    driverId?: string | null;
    driverName?: string | null;
    driverPhone?: string | null;
    licensePlate?: string | null;
    cancelledBy: string;
    cancellationReason?: string | null;
    driverRemark?: string | null;
    remarkSubmittedAt?: string | null;
    cancelledAt: string;
    notes?: string | null;
    deductedAmount: number;
    refundedAmount: number;
    refundStatus: "REFUNDED" | "PENDING_REFUND" | "NOT_DEDUCTED";
    refundedAt?: string | null;
    refundDelaySeconds?: number | null;
}

interface CancellationStats {
    total: number;
    byDriver: number;
    byCustomer: number;
    withRemark: number;
    awaitingRemark: number;
    totalRefundedLRD: number;
    refundedCount: number;
}

export default function AdminCancellationsPage() {
    const [items, setItems] = useState<CancellationItem[]>([]);
    const [stats, setStats] = useState<CancellationStats | null>(null);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<"ALL" | "DRIVER" | "RIDER" | "WITH_REMARK" | "REFUNDED">("ALL");
    const [search, setSearch] = useState("");

    const getAuthHeaders = useCallback((): HeadersInit => {
        const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
        return {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
    }, []);

    const fetchCancellations = useCallback(async () => {
        try {
            const res = await fetch(`/api/admin/cancellations?_t=${Date.now()}`, {
                cache: "no-store",
                headers: getAuthHeaders(),
            });
            if (res.ok) {
                const data = await res.json();
                setItems(Array.isArray(data.items) ? data.items : []);
                setStats(data.stats || null);
            }
        } catch (err) {
            console.error("Failed to fetch cancellation remarks:", err);
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        fetchCancellations();

        let sse: EventSource | null = null;
        try {
            sse = new EventSource("/api/rides/stream");
            sse.onmessage = (event) => {
                try {
                    const payload = JSON.parse(event.data);
                    if (["RIDE_CANCELLED", "RIDE_UPDATED", "WALLET_UPDATED"].includes(payload.type)) {
                        fetchCancellations();
                    }
                } catch {}
            };
        } catch {}

        const timer = setInterval(fetchCancellations, 10000);
        const onVisible = () => {
            if (document.visibilityState === "visible") fetchCancellations();
        };
        document.addEventListener("visibilitychange", onVisible);

        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisible);
            sse?.close();
        };
    }, [fetchCancellations]);

    const filteredItems = items.filter((item) => {
        if (filter === "DRIVER" && item.cancelledBy !== "DRIVER") return false;
        if (filter === "RIDER" && item.cancelledBy !== "RIDER") return false;
        if (filter === "WITH_REMARK" && !item.driverRemark) return false;
        if (filter === "REFUNDED" && item.refundStatus !== "REFUNDED") return false;

        const q = search.trim().toLowerCase();
        if (!q) return true;
        return (
            item.bookingReference.toLowerCase().includes(q) ||
            (item.driverName || "").toLowerCase().includes(q) ||
            item.passengerName.toLowerCase().includes(q) ||
            (item.driverRemark || "").toLowerCase().includes(q) ||
            (item.cancellationReason || "").toLowerCase().includes(q) ||
            item.originAddress.toLowerCase().includes(q) ||
            item.destAddress.toLowerCase().includes(q)
        );
    });

    return (
        <div className="space-y-6 pb-12">
            {/* Header */}
            <div className="bg-white p-6 rounded-[2rem] border border-slate-200/80 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <Link
                            href="/admin/dispatch"
                            className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-500 hover:text-slate-900"
                        >
                            <ArrowLeft size={12} /> Dispatch
                        </Link>
                        <span className="text-slate-300">·</span>
                        <span className="text-[10px] font-black uppercase tracking-wider text-red-600">Live Cancellation Audit</span>
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        Cancellation Remarks &amp; Wallet Refunds
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
                        View driver remarks for both driver- and customer-cancelled rides and track automatic 5-second wallet refunds.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={() => fetchCancellations()}
                    className="self-start lg:self-auto inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer"
                >
                    <RefreshCcw size={14} /> Refresh Logs
                </button>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/80 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Total Cancellations</p>
                    <p className="text-3xl font-black text-slate-900 mt-1 tabular-nums">{stats?.total ?? items.length}</p>
                    <p className="text-[11px] font-bold text-slate-500 mt-1">
                        {stats?.byDriver ?? 0} by Driver · {stats?.byCustomer ?? 0} by Customer
                    </p>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/80 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Driver Remarks Logged</p>
                    <p className="text-3xl font-black text-indigo-700 mt-1 tabular-nums">{stats?.withRemark ?? 0}</p>
                    <p className="text-[11px] font-bold text-slate-500 mt-1">
                        {stats?.awaitingRemark ?? 0} awaiting driver remark
                    </p>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/80 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Wallet Deposits Refunded</p>
                    <p className="text-3xl font-black text-emerald-700 mt-1 tabular-nums">{stats?.refundedCount ?? 0}</p>
                    <p className="text-[11px] font-bold text-emerald-600 mt-1">Processed automatically (&lt;5s)</p>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/80 shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Total Amount Refunded</p>
                    <p className="text-3xl font-black text-slate-900 mt-1 tabular-nums">
                        {Number(stats?.totalRefundedLRD ?? 0).toFixed(0)} <span className="text-sm font-bold text-slate-400">LRD</span>
                    </p>
                    <p className="text-[11px] font-bold text-slate-500 mt-1">Returned to driver wallets</p>
                </div>
            </div>

            {/* Filters & Search */}
            <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-2xl">
                    {[
                        { key: "ALL", label: "All" },
                        { key: "DRIVER", label: "By Driver" },
                        { key: "RIDER", label: "By Customer" },
                        { key: "WITH_REMARK", label: "With Remark" },
                        { key: "REFUNDED", label: "Refunded" },
                    ].map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setFilter(tab.key as any)}
                            className={`px-3.5 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all ${
                                filter === tab.key
                                    ? "bg-white text-slate-900 shadow-sm"
                                    : "text-slate-500 hover:text-slate-900"
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                <div className="relative w-full md:w-72">
                    <Search size={15} className="text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search remark, driver, passenger, #ref..."
                        className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-bold text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                </div>
            </div>

            {/* Cancellation Remarks List */}
            {loading ? (
                <div className="bg-white rounded-3xl p-12 text-center text-slate-400 font-bold text-sm border border-slate-200/80">
                    Loading cancellation remarks and wallet refund history...
                </div>
            ) : filteredItems.length === 0 ? (
                <div className="bg-white rounded-3xl p-12 text-center border-2 border-dashed border-slate-200">
                    <AlertTriangle size={32} className="text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-black text-slate-700">No matching cancellation records</p>
                    <p className="text-xs text-slate-400 mt-1">
                        Remarks submitted by drivers when rides are cancelled by either party will appear here immediately.
                    </p>
                </div>
            ) : (
                <div className="space-y-4">
                    {filteredItems.map((item) => (
                        <div
                            key={item.id}
                            className="bg-white rounded-[1.75rem] border border-slate-200/90 shadow-sm p-5 sm:p-6 space-y-4 hover:border-slate-300 transition-all"
                        >
                            {/* Top Row */}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 flex-wrap">
                                    <span className="px-3 py-1 rounded-xl bg-slate-900 text-white text-xs font-black tracking-wider">
                                        #{item.bookingReference}
                                    </span>
                                    <span
                                        className={`px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                                            item.cancelledBy === "DRIVER"
                                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                                : "bg-red-50 text-red-700 border-red-200"
                                        }`}
                                    >
                                        Cancelled by {item.cancelledBy === "DRIVER" ? "Driver" : "Customer"}
                                    </span>
                                    <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1">
                                        <Clock size={12} />
                                        {new Date(item.cancelledAt).toLocaleString()}
                                    </span>
                                </div>

                                {/* Wallet Refund Pill */}
                                <div>
                                    {item.refundStatus === "REFUNDED" ? (
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-black">
                                            <CheckCircle2 size={14} className="text-emerald-600" />
                                            Refunded +{Number(item.refundedAmount).toFixed(0)} LRD
                                            {item.refundDelaySeconds !== null && item.refundDelaySeconds !== undefined
                                                ? ` (${item.refundDelaySeconds}s)`
                                                : ""}
                                        </span>
                                    ) : item.refundStatus === "PENDING_REFUND" ? (
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-black">
                                            <Wallet size={14} /> Pending Refund ({item.deductedAmount} LRD)
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold">
                                            No Deposit Deducted
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* People & Route */}
                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                                <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-1">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                        <User size={11} /> Passenger
                                    </p>
                                    <p className="font-black text-slate-900 text-sm">{item.passengerName}</p>
                                    {item.passengerPhone && <p className="text-slate-500 font-semibold">{item.passengerPhone}</p>}
                                </div>

                                <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-1">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                        <Car size={11} /> Assigned / Reporting Driver
                                    </p>
                                    <p className="font-black text-slate-900 text-sm">{item.driverName || "Unassigned"}</p>
                                    <p className="text-slate-500 font-semibold">
                                        {item.licensePlate ? `Plate: ${item.licensePlate}` : ""}
                                        {item.driverPhone ? ` · ${item.driverPhone}` : ""}
                                    </p>
                                </div>

                                <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-100 space-y-1.5">
                                    <div className="flex items-center gap-1.5 font-bold text-slate-700 truncate">
                                        <MapPin size={12} className="text-red-500 shrink-0" />
                                        <span className="truncate">{item.originAddress}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5 font-bold text-slate-700 truncate">
                                        <Navigation size={12} className="text-slate-900 shrink-0" />
                                        <span className="truncate">{item.destAddress}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Driver Remark Box */}
                            <div
                                className={`rounded-2xl p-4 border ${
                                    item.driverRemark
                                        ? "bg-indigo-50/70 border-indigo-200"
                                        : "bg-slate-50 border-slate-200"
                                }`}
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                                        <MessageSquare size={12} /> Driver Remark for Admin
                                    </span>
                                    {item.remarkSubmittedAt && (
                                        <span className="text-[10px] font-bold text-indigo-700">
                                            Submitted {new Date(item.remarkSubmittedAt).toLocaleString()}
                                        </span>
                                    )}
                                </div>
                                {item.driverRemark ? (
                                    <p className="text-sm font-bold text-slate-900 leading-relaxed">
                                        &ldquo;{item.driverRemark}&rdquo;
                                    </p>
                                ) : (
                                    <p className="text-xs font-semibold text-slate-500 italic">
                                        No separate driver remark submitted yet.
                                        {item.cancellationReason ? ` System reason: ${item.cancellationReason}` : ""}
                                    </p>
                                )}
                                {item.cancellationReason && item.driverRemark && item.cancellationReason !== item.driverRemark && (
                                    <p className="text-[11px] font-semibold text-slate-600 mt-2">
                                        Selected Category: {item.cancellationReason}
                                    </p>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
