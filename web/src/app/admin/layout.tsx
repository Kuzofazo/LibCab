"use client";

import React, { useState } from "react";
import Image from "next/image";
import { Menu } from "lucide-react";
import AdminSidebar from "@/components/admin/Sidebar";
import AdminGuard from "@/components/admin/AdminGuard";
import AdminNotificationListener from "@/components/admin/AdminNotificationListener";

export default function AdminLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

    return (
        <AdminGuard>
            <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-red-700 flex font-sans selection:bg-black selection:text-white">
                <AdminSidebar
                    mobileOpen={mobileSidebarOpen}
                    onClose={() => setMobileSidebarOpen(false)}
                />
                <main className="flex-1 min-w-0 w-full lg:pl-64 xl:pl-72 p-2 sm:p-4 lg:p-6 xl:p-8 relative z-10">
                    <div className="bg-slate-100 rounded-2xl sm:rounded-3xl lg:rounded-[2.5rem] min-h-[calc(100vh-1rem)] sm:min-h-[calc(100vh-2rem)] lg:min-h-[calc(100vh-3rem)] shadow-2xl p-4 sm:p-6 lg:p-8 border border-white/40 backdrop-blur-sm min-w-0 max-w-full overflow-x-hidden">
                        <header className="flex items-center justify-between gap-3 mb-6 lg:mb-8 border-b border-slate-200/60 pb-4 lg:pb-6">
                            <div className="flex items-center gap-3 min-w-0">
                                <button
                                    type="button"
                                    onClick={() => setMobileSidebarOpen(true)}
                                    aria-label="Open navigation menu"
                                    className="lg:hidden p-2.5 rounded-2xl bg-white border border-slate-200 text-slate-900 shadow-sm hover:bg-slate-50 active:scale-95 transition-all shrink-0"
                                >
                                    <Menu size={20} />
                                </button>
                                <div className="min-w-0">
                                    <h1 className="text-lg sm:text-2xl lg:text-3xl font-black text-[#0F2F2F] tracking-tight truncate">
                                        Intelligence Center
                                    </h1>
                                    <p className="text-slate-400 font-bold uppercase text-[9px] sm:text-[10px] tracking-[0.18em] mt-0.5 truncate">
                                        Operational Fleet Oversight
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
                                <AdminNotificationListener />
                                <div className="text-right hidden xl:block pl-3 border-l border-slate-200">
                                    <p className="text-lg font-black text-[#0F2F2F] leading-tight">AfriCab Elite</p>
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Master Terminal</p>
                                </div>
                                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl overflow-hidden shadow-lg rotate-2 hover:rotate-0 transition-transform shrink-0">
                                    <Image
                                        src="/africab-logo.png"
                                        alt="AfriCab Logo"
                                        width={48}
                                        height={48}
                                        className="w-full h-full object-cover"
                                    />
                                </div>
                            </div>
                        </header>

                        <div className="relative z-10 min-w-0 max-w-full">
                            {children}
                        </div>
                    </div>
                </main>
            </div>
        </AdminGuard>
    );
}
