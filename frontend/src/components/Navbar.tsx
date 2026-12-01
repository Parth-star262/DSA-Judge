'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import {
  Code2,
  LogOut,
  User,
  Zap,
  Sparkles,
  Trophy,
  Shield,
  Menu,
  X,
  CheckCircle2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

export default function Navbar() {
  const { user, logout, enroll, isEnrolled } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollNotice, setEnrollNotice] = useState<string | null>(null);

  const handleLogout = () => {
    logout();
    setMobileOpen(false);
    router.push('/');
  };

  const handleEnroll = async () => {
    if (enrolling) return;
    setEnrolling(true);
    setEnrollNotice(null);
    const res = await enroll();
    setEnrolling(false);
    if (!res.ok) {
      const msg = res.message || 'Enrollment failed';
      setEnrollNotice(msg);
      setTimeout(() => setEnrollNotice(null), 4000);
      if (msg.toLowerCase().includes('login')) {
        router.push('/login');
      }
    }
  };

  const navLinks = [
    { name: 'Problems', href: '/problems', icon: Code2 },
    { name: 'AI Coach', href: '/interview', icon: Sparkles },
    ...(user ? [{ name: 'Profile', href: '/profile', icon: User }] : []),
    ...(user?.role === 'ADMIN' ? [{ name: 'Leaderboard', href: '/leaderboard', icon: Trophy }] : []),
  ];

  return (
    <header className="sticky top-0 z-50 w-full border-b border-white/[0.08] bg-[#06070d]/85 backdrop-blur-xl supports-[backdrop-filter]:bg-[#06070d]/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand Logo */}
        <Link href="/" className="flex items-center gap-2.5 group shrink-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 p-[1px] shadow-md shadow-indigo-500/20 group-hover:shadow-indigo-500/40 transition-shadow">
            <div className="w-full h-full bg-[#0b0d17] rounded-[11px] flex items-center justify-center group-hover:bg-transparent transition-colors">
              <Code2 size={18} className="text-indigo-400 group-hover:text-white transition-colors" />
            </div>
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-white">
            DSA<span className="text-indigo-400">Judge</span>
          </span>
        </Link>

        {/* Desktop Navigation Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-1 bg-white/[0.03] p-1 rounded-xl border border-white/[0.08]"
        >
          {navLinks.map((link) => {
            const Icon = link.icon;
            const isActive = pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`relative px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                  isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeNav"
                    className="absolute inset-0 bg-indigo-500/20 border border-indigo-500/30 rounded-lg"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  <Icon size={15} className={isActive ? 'text-indigo-300' : 'text-slate-400'} />
                  {link.name}
                </span>
              </Link>
            );
          })}

          {user?.role === 'ADMIN' && (
            <Link
              href="/admin"
              className={`relative px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
                pathname.startsWith('/admin')
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-amber-400/80 hover:text-amber-300'
              }`}
            >
              <Shield size={15} />
              Admin
            </Link>
          )}
        </nav>

        {/* Right Actions & User State */}
        <div className="flex items-center gap-2.5">
          {user ? (
            <div className="flex items-center gap-2.5">
              {!isEnrolled ? (
                <button
                  onClick={handleEnroll}
                  disabled={enrolling}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Zap size={13} className="text-amber-300" />
                  {enrolling ? 'Enrolling...' : 'Enroll Free'}
                </button>
              ) : (
                <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium">
                  <CheckCircle2 size={13} /> Enrolled
                </div>
              )}

              <Link
                href="/profile"
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-colors"
              >
                <div className="w-6 h-6 rounded-md bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white text-xs font-bold">
                  {user.name ? user.name.charAt(0).toUpperCase() : <User size={12} />}
                </div>
                <span className="hidden sm:block text-xs font-semibold text-slate-200 max-w-[120px] truncate">
                  {user.name}
                </span>
              </Link>

              <button
                onClick={handleLogout}
                className="hidden md:inline-flex p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-2">
              <Link
                href="/login"
                className="text-xs font-semibold text-slate-300 hover:text-white px-3.5 py-2 rounded-lg hover:bg-white/[0.05] transition-colors"
              >
                Sign In
              </Link>
              <Link href="/register" className="btn-primary py-2 px-4 text-xs font-semibold rounded-lg">
                Get Started
              </Link>
            </div>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] border border-white/[0.08] cursor-pointer"
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          >
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {/* Non-blocking Enrollment Notice */}
      {enrollNotice && (
        <div className="border-t border-rose-500/20 bg-rose-500/10 px-4 py-2 text-center text-xs text-rose-200 font-medium">
          {enrollNotice}
        </div>
      )}

      {/* Mobile Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="md:hidden overflow-hidden border-t border-white/[0.08] bg-[#090b14]"
          >
            <div className="px-4 py-3 space-y-1.5">
              {navLinks.map((link) => {
                const Icon = link.icon;
                const isActive = pathname === link.href || pathname.startsWith(`${link.href}/`);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-indigo-500/15 text-white border border-indigo-500/30'
                        : 'text-slate-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon size={16} className={isActive ? 'text-indigo-300' : 'text-slate-400'} />
                    {link.name}
                  </Link>
                );
              })}

              {user?.role === 'ADMIN' && (
                <Link
                  href="/admin"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-amber-300 hover:bg-amber-500/10"
                >
                  <Shield size={16} />
                  Admin Panel
                </Link>
              )}

              <div className="pt-2 mt-2 border-t border-white/[0.08] flex items-center gap-2">
                {user ? (
                  <>
                    {!isEnrolled && (
                      <button
                        onClick={handleEnroll}
                        disabled={enrolling}
                        className="flex-1 py-2 px-3 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 text-xs font-semibold cursor-pointer"
                      >
                        {enrolling ? 'Enrolling...' : 'Enroll Free'}
                      </button>
                    )}
                    <button
                      onClick={handleLogout}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs font-semibold cursor-pointer"
                    >
                      <LogOut size={14} /> Sign Out
                    </button>
                  </>
                ) : (
                  <>
                    <Link
                      href="/login"
                      onClick={() => setMobileOpen(false)}
                      className="flex-1 text-center py-2 px-3 rounded-lg border border-white/10 text-slate-200 text-xs font-semibold"
                    >
                      Sign In
                    </Link>
                    <Link
                      href="/register"
                      onClick={() => setMobileOpen(false)}
                      className="flex-1 text-center btn-primary py-2 px-3 text-xs font-semibold"
                    >
                      Get Started
                    </Link>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
