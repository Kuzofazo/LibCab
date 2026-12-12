"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
    LayoutDashboard,
    Users,
    Map,
    CreditCard,
    Settings,
    Ticket,
    MapPin,
    Lightbulb,
    ChevronUp,
    ChevronDown,
    Radio,
    Star,
    Building2,
    UserCheck,
    CalendarClock,
    Luggage,
    Wallet,
    X,
    MessageSquareWarning
} from "lucide-react";
import { cn } from "@/lib/utils";

const menuItems = [
    { icon: LayoutDashboard, label: "DASHBOARD", href: "/admin" },
    { icon: CalendarClock, label: "SCHEDULED RIDES", href: "/admin/scheduled", isNewFeature: true },
    { icon: UserCheck, label: "DRIVER SIGN-UP", href: "/admin/driver-signups", isNewFeature: true },
    { icon: Wallet, label: "DRIVER WALLETS", href: "/admin/wallets", isNewFeature: true },
    { icon: Radio, label: "FLEET TRACKING", href: "/admin/fleet" },
    { icon: Building2, label: "COMPANIES", href: "/admin/companies" },
    { icon: Map, label: "DISPATCH", href: "/admin/dispatch" },
    { icon: MessageSquareWarning, label: "CANCELLATIONS", href: "/admin/cancellations", isNewFeature: true },
    { icon: Luggage, label: "LOST ITEMS", href: "/admin/lost-items", isNewFeature: true },
    { icon: Star, label: "REVIEWS & QUALITY", href: "/admin/reviews" },
    { icon: Lightbulb, label: "INSIGHTS", href: "/admin/insights" },
    { icon: Users, label: "USERS", href: "/admin/users" },
    { icon: MapPin, label: "PRICING", href: "/admin/pricing" },
    { icon: Ticket, label: "COUPONS & PROMOS", href: "/admin/coupons" },
    { icon: CreditCard, label: "PAYMENTS", href: "/admin/payments" },
    { icon: Settings, label: "SETTINGS", href: "/admin/settings" },
];

interface AdminSidebarProps {
    mobileOpen?: boolean;
    onClose?: () => void;
}

export default function AdminSidebar({ mobileOpen = false, onClose }: AdminSidebarProps) {
    const pathname = usePathname();
    const [user, setUser] = useState<{name: string, email: string} | null>(null);
    const navRef = useRef<HTMLElement>(null);
    const [showUpBtn, setShowUpBtn] = useState(false);
    const [showDownBtn, setShowDownBtn] = useState(false);
    const [pendingCount, setPendingCount] = useState<number>(0);
    const [ineligibleWallets, setIneligibleWallets] = useState<number>(0);
    const [scheduledCount, setScheduledCount] = useState<number>(0);
    const [lostItemsCount, setLostItemsCount] = useState<number>(0);

    useEffect(() => {
        const fetchPendingCount = async () => {
            try {
                const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
                if (!token) return;
                const res = await fetch("/api/admin/driver-signups", {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data?.stats?.pending !== undefined) {
                        setPendingCount(data.stats.pending);
                    }
                }
            } catch {}
        };

        const fetchCounts = async () => {
            try {
                const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
                if (!token) return;

                // Driver signups
                fetch("/api/admin/driver-signups", { headers: { Authorization: `Bearer ${token}` } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => { if (d?.stats?.pending !== undefined) setPendingCount(d.stats.pending); })
                    .catch(() => {});

                // Wallets
                fetch("/api/admin/wallets?filter=INELIGIBLE", { headers: { Authorization: `Bearer ${token}` } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => { setIneligibleWallets(d?.stats?.ineligibleDrivers ?? 0); })
                    .catch(() => {});

                // Scheduled rides
                fetch("/api/rides/scheduled?status=CONFIRMED", { headers: { Authorization: `Bearer ${token}` } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => { if (Array.isArray(d)) setScheduledCount(d.length); })
                    .catch(() => {});

                // Lost items
                fetch("/api/admin/lost-items?status=PENDING", { headers: { Authorization: `Bearer ${token}` } })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => { if (d?.counts?.pending !== undefined) setLostItemsCount(d.counts.pending); })
                    .catch(() => {});
            } catch {}
        };

        fetchCounts();
        const interval = setInterval(fetchCounts, 30000);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        const userStr = localStorage.getItem("user");
        if (userStr) {
            try {
                const u = JSON.parse(userStr);
                setUser(u);
            } catch {}
        }
    }, []);

    const checkScroll = () => {
        if (navRef.current) {
            const { scrollTop, scrollHeight, clientHeight } = navRef.current;
            setShowUpBtn(scrollTop > 10);
            setShowDownBtn(scrollTop + clientHeight < scrollHeight - 10);
        }
    };

    useEffect(() => {
        const nav = navRef.current;
        if (nav) {
            nav.addEventListener("scroll", checkScroll);
            // Initial check
            checkScroll();
            // Also check on window resize
            window.addEventListener("resize", checkScroll);
            
            // Check again after a short delay to account for rendering
            const timer = setTimeout(checkScroll, 500);
            return () => {
                nav.removeEventListener("scroll", checkScroll);
                window.removeEventListener("resize", checkScroll);
                clearTimeout(timer);
            };
        }
    }, []);

    useEffect(() => {
        if (!mobileOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose?.();
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [mobileOpen, onClose]);

    const scrollNav = (direction: 'up' | 'down') => {
        if (navRef.current) {
            const scrollAmount = direction === 'up' ? -150 : 150;
            navRef.current.scrollBy({ top: scrollAmount, behavior: 'smooth' });
        }
    };

    return (
        <>
            {mobileOpen && (
                <div
                    onClick={onClose}
                    aria-hidden="true"
                    className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 lg:hidden transition-opacity"
                />
            )}
            <aside
                className={cn(
                    "w-72 lg:w-64 xl:w-72 bg-black text-white h-[100dvh] fixed left-0 top-0 overflow-hidden flex flex-col z-50 border-r border-white/10 transition-transform duration-300 ease-out",
                    mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full lg:translate-x-0"
                )}
            >
                {/* Profile Header */}
                <div className="p-4 pb-2 shrink-0">
                    <div className="bg-[#111111] rounded-2xl p-4 text-center relative overflow-hidden border border-white/5">
                        <div className="absolute top-2.5 left-3.5 flex items-center gap-1.5">
                            <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                            <span className="text-[8px] font-black text-green-500 uppercase tracking-widest">Active</span>
                        </div>
                        <div className="absolute top-2 right-2.5 flex items-center gap-1.5">
                            <Link
                                href="/admin/settings"
                                onClick={() => onClose?.()}
                                className="p-1 text-white/30 hover:text-white transition-colors"
                                title="Admin Settings"
                            >
                                <Settings size={13} />
                            </Link>
                            {onClose && (
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="lg:hidden p-1 rounded-lg bg-white/10 text-white/70 hover:text-white transition-colors"
                                    aria-label="Close navigation menu"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        <div className="w-12 h-12 rounded-full mx-auto mb-2.5 overflow-hidden border-2 border-white/10">
                            <Image
                                src="/africab-logo.png"
                                alt="AfriCab Logo"
                                width={48}
                                height={48}
                                className="w-full h-full object-cover"
                            />
                        </div>
                        <h2 className="text-sm font-black tracking-tight truncate">{user?.name || "JOTHAN TAYLOR"}</h2>
                        <p className="text-[9px] text-white/40 font-bold uppercase tracking-widest mt-0.5">Fleet Administrator</p>
                    </div>
                </div>

                {/* Navigation with Clean Scroll Indicators */}
                <div className="flex-1 relative overflow-hidden flex flex-col min-h-0">
                    <AnimatePresence>
                        {showUpBtn && (
                            <motion.button
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -6 }}
                                type="button"
                                onClick={() => scrollNav('up')}
                                aria-label="Scroll navigation up"
                                className="absolute top-0 inset-x-0 z-20 bg-gradient-to-b from-black via-black/80 to-transparent pt-1.5 pb-4 flex justify-center text-white/50 hover:text-white transition-colors"
                            >
                                <ChevronUp size={16} strokeWidth={3} />
                            </motion.button>
                        )}
                    </AnimatePresence>

                    <nav
                        ref={navRef}
                        className="flex-1 py-2 space-y-1 overflow-y-auto overflow-x-hidden scrollbar-hide"
                    >
                        {menuItems.map((item) => {
                            const isActive = pathname === item.href;
                            return (
                                <Link
                                    key={item.label}
                                    href={item.href}
                                    prefetch={true}
                                    onClick={() => onClose?.()}
                                    className={cn(
                                        "mx-3 px-4 py-2.5 rounded-2xl flex items-center gap-3 text-[11px] font-black tracking-[0.12em] transition-all relative group",
                                        isActive
                                            ? "bg-slate-100 text-black shadow-lg"
                                            : "text-white/55 hover:text-white hover:bg-white/10"
                                    )}
                                >
                                    <item.icon size={17} className={cn("shrink-0", isActive ? "text-black" : "text-white/45 group-hover:text-white")} />
                                    <span className="flex-1 truncate">{item.label}</span>
                                    {item.href === "/admin/driver-signups" && pendingCount > 0 && (
                                        <span className={cn(
                                            "ml-auto px-2 py-0.5 text-[9px] font-black rounded-full transition-colors flex items-center justify-center animate-pulse shrink-0",
                                            isActive ? "bg-black text-amber-400" : "bg-amber-500 text-black shadow-lg shadow-amber-500/30"
                                        )}>
                                            {pendingCount}
                                        </span>
                                    )}
                                    {item.href === "/admin/scheduled" && scheduledCount > 0 && (
                                        <span className={cn(
                                            "ml-auto px-2 py-0.5 text-[9px] font-black rounded-full transition-colors flex items-center justify-center shrink-0",
                                            isActive ? "bg-black text-blue-400" : "bg-blue-500 text-white shadow-lg shadow-blue-500/30"
                                        )}>
                                            {scheduledCount}
                                        </span>
                                    )}
                                    {item.href === "/admin/lost-items" && lostItemsCount > 0 && (
                                        <span className={cn(
                                            "ml-auto px-2 py-0.5 text-[9px] font-black rounded-full transition-colors flex items-center justify-center animate-pulse shrink-0",
                                            isActive ? "bg-black text-purple-400" : "bg-purple-600 text-white shadow-lg shadow-purple-600/30"
                                        )}>
                                            {lostItemsCount}
                                        </span>
                                    )}
                                    {item.href === "/admin/wallets" && ineligibleWallets > 0 && (
                                        <span className={cn(
                                            "ml-auto px-2 py-0.5 text-[9px] font-black rounded-full transition-colors flex items-center justify-center shrink-0",
                                            isActive ? "bg-black text-orange-400" : "bg-orange-500 text-black shadow-lg shadow-orange-500/30"
                                        )}>
                                            {ineligibleWallets}
                                        </span>
                                    )}
                                </Link>
                            );
                        })}
                    </nav>

                    <AnimatePresence>
                        {showDownBtn && (
                            <motion.button
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: 6 }}
                                type="button"
                                onClick={() => scrollNav('down')}
                                aria-label="Scroll navigation down"
                                className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black via-black/80 to-transparent pb-1.5 pt-4 flex justify-center text-white/50 hover:text-white transition-colors"
                            >
                                <ChevronDown size={16} strokeWidth={3} />
                            </motion.button>
                        )}
                    </AnimatePresence>
                </div>

                {/* Bottom Section */}
                <div className="p-4 pt-2 shrink-0">
                    <div className="bg-white/5 rounded-2xl p-3.5 relative overflow-hidden group hover:bg-white/10 transition-all cursor-pointer border border-white/5">
                        <div className="absolute top-0 right-0 -mr-4 -mt-4 w-16 h-16 bg-white/5 rounded-full blur-xl group-hover:bg-white/10" />
                        <p className="text-[9px] font-black text-white/30 uppercase tracking-widest mb-1">System Status</p>
                        <div className="flex items-center gap-2">
                            <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                            <span className="text-[10px] font-bold text-white/80">FLEET ONLINE</span>
                        </div>
                    </div>
                </div>
            </aside>
        </>
    );
}
