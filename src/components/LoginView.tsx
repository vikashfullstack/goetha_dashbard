import React, { useEffect, useState } from 'react';
import { ArrowRight, Lock, Mail, Moon, ShieldCheck, Sun } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { apiFetch, GOETHE_ASSETS, setToken } from '../lib/api';
import type { User } from '../types';

interface LoginViewProps {
  onSuccess: (user: User) => void;
  dark: boolean;
  onToggleTheme: () => void;
}

const HERO_SLIDES = [
  { url: GOETHE_ASSETS.courseImages[0].url, alt: 'Goethe Kolleg German language collaboration' },
  { url: GOETHE_ASSETS.courseImages[1].url, alt: 'Goethe Kolleg live online language lesson' },
  { url: GOETHE_ASSETS.courseImages[2].url, alt: 'Goethe Kolleg interactive digital learning' },
  { url: GOETHE_ASSETS.courseImages[4].url, alt: 'Goethe Kolleg online student portal' },
];

const FLOATING_MOTES = [
  { left: '12%', top: '78%', size: 6, duration: 9, delay: 0 },
  { left: '28%', top: '65%', size: 4, duration: 11, delay: 1.4 },
  { left: '46%', top: '82%', size: 5, duration: 8.5, delay: 0.6 },
  { left: '64%', top: '72%', size: 7, duration: 12, delay: 2.1 },
  { left: '79%', top: '85%', size: 5, duration: 10, delay: 0.9 },
  { left: '88%', top: '60%', size: 4, duration: 9.5, delay: 1.8 },
  { left: '20%', top: '35%', size: 5, duration: 11.5, delay: 2.5 },
  { left: '72%', top: '28%', size: 6, duration: 10.5, delay: 0.3 },
];

export const LoginView: React.FC<LoginViewProps> = ({ onSuccess, dark, onToggleTheme }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 5500);
    return () => clearInterval(timer);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Institutional Visual Showcase with Animated Backdrop */}
      <div className="hidden lg:flex lg:col-span-7 relative overflow-hidden bg-slate-950 flex-col justify-between p-10">
        {/* Crossfading Ken Burns Campus & Course Photography */}
        <AnimatePresence mode="sync">
          <motion.img
            key={HERO_SLIDES[slideIdx].url}
            src={HERO_SLIDES[slideIdx].url}
            alt={HERO_SLIDES[slideIdx].alt}
            referrerPolicy="no-referrer"
            initial={{ opacity: 0, scale: 1.13, x: '-2%' }}
            animate={{ opacity: 0.44, scale: 1.01, x: '1.5%' }}
            exit={{ opacity: 0, scale: 1.04 }}
            transition={{
              opacity: { duration: 1.4, ease: 'easeInOut' },
              scale: { duration: 6, ease: 'easeOut' },
              x: { duration: 6, ease: 'easeInOut' },
            }}
            className="absolute inset-0 w-full h-full object-cover will-change-transform"
          />
        </AnimatePresence>

        {/* Slowly Drifting Ambient Goethe-Amber & Slate Aurora Orbs */}
        <motion.div
          aria-hidden="true"
          animate={{
            x: ['-12%', '18%', '-12%'],
            y: ['-8%', '14%', '-8%'],
            scale: [1, 1.22, 1],
          }}
          transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -top-24 -left-24 w-[32rem] h-[32rem] rounded-full bg-amber-500/25 blur-3xl will-change-transform"
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: ['14%', '-16%', '14%'],
            y: ['10%', '-12%', '10%'],
            scale: [1.1, 0.9, 1.1],
          }}
          transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -bottom-28 right-0 w-[34rem] h-[34rem] rounded-full bg-orange-500/20 blur-3xl will-change-transform"
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: ['-8%', '10%', '-8%'],
            opacity: [0.22, 0.42, 0.22],
            y: ['4%', '-10%', '4%'],
          }}
          transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute top-1/3 right-1/4 w-80 h-80 rounded-full bg-sky-400/15 blur-3xl will-change-transform"
        />

        {/* Floating Golden Light Motes */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {FLOATING_MOTES.map((m, idx) => (
            <motion.span
              key={idx}
              style={{ left: m.left, top: m.top, width: m.size, height: m.size }}
              animate={{
                y: [0, -70, -140],
                x: [0, idx % 2 === 0 ? 18 : -18, 0],
                opacity: [0, 0.75, 0],
                scale: [0.6, 1.15, 0.7],
              }}
              transition={{
                duration: m.duration,
                delay: m.delay,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
              className="absolute rounded-full bg-amber-300/80 shadow-[0_0_12px_rgba(251,191,36,0.8)] will-change-transform"
            />
          ))}
        </div>

        {/* Subtle Architectural Grid Overlay */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/40" />

        <div className="relative z-10 flex items-center justify-between">
          <div className="inline-flex items-center bg-white px-3.5 py-2 rounded-lg shadow-sm">
            <img
              src={GOETHE_ASSETS.logo}
              alt="Goethe Kolleg"
              referrerPolicy="no-referrer"
              className="h-8 w-auto object-contain"
            />
          </div>
          <span className="text-xs font-mono text-amber-300 tracking-wide uppercase">
            Admissions & Student Lead CRM
          </span>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, ease: 'easeOut' }}
          className="relative z-10 space-y-6 max-w-2xl"
        >
          <div className="space-y-3">
            <h1 className="font-display text-4xl font-bold text-white leading-tight tracking-tight">
              Centralized Admissions Intelligence for Goethe Kolleg.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Manage German, French, Spanish, Japanese, Italian, and Web Development enquiries from initial lead capture through counselling, documentation, fee collection, and confirmed enrollment.
            </p>
          </div>

          {/* Official Goethe Kolleg Course Preview Strip */}
          <div className="grid grid-cols-3 gap-3 pt-2">
            {[
              { title: 'French Language', img: GOETHE_ASSETS.courseImages[1].url },
              { title: 'Spanish Language', img: GOETHE_ASSETS.courseImages[2].url },
              { title: 'Web Development', img: GOETHE_ASSETS.courseImages[5].url },
            ].map((item, idx) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.15 + idx * 0.1 }}
                whileHover={{ y: -3 }}
                className="rounded-lg overflow-hidden border border-white/15 bg-slate-900/70 backdrop-blur-sm"
              >
                <div className="aspect-[16/10] w-full overflow-hidden">
                  <img
                    src={item.img}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="px-2.5 py-2 text-[11px] font-medium text-slate-200 truncate">
                  {item.title}
                </div>
              </motion.div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="flex items-center gap-4 text-xs text-slate-400 flex-wrap">
              <span>11-Stage Pipeline</span>
              <span>·</span>
              <span>Role-Based Access</span>
              <span>·</span>
              <span>AI Counsellor Assistant</span>
              <span>·</span>
              <span>Excel & PDF Reporting</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
              {HERO_SLIDES.map((s, idx) => (
                <button
                  key={s.url}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  className={`h-1 rounded-full transition-all duration-500 cursor-pointer ${
                    idx === slideIdx ? 'w-6 bg-amber-400' : 'w-2 bg-white/25 hover:bg-white/45'
                  }`}
                />
              ))}
            </div>
          </div>
        </motion.div>
      </div>

      {/* Right Sign-In Column with Responsive Animated Ambient Backdrop */}
      <div className="lg:col-span-5 relative overflow-hidden flex flex-col justify-between p-6 sm:p-10 bg-slate-50 dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800">
        {/* Flowing Ambient Mesh & Rotating Rings (visible on all screen sizes) */}
        <motion.div
          aria-hidden="true"
          animate={{
            x: ['-18%', '22%', '-18%'],
            y: ['-12%', '16%', '-12%'],
            scale: [1, 1.18, 1],
          }}
          transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -top-28 -right-24 w-96 h-96 rounded-full bg-amber-400/20 dark:bg-amber-500/15 blur-3xl will-change-transform"
        />
        <motion.div
          aria-hidden="true"
          animate={{
            x: ['18%', '-16%', '18%'],
            y: ['14%', '-14%', '14%'],
            scale: [1.08, 0.92, 1.08],
          }}
          transition={{ duration: 15, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute -bottom-32 -left-24 w-[26rem] h-[26rem] rounded-full bg-amber-600/15 dark:bg-orange-500/15 blur-3xl will-change-transform"
        />
        <motion.div
          aria-hidden="true"
          animate={{ rotate: 360 }}
          transition={{ duration: 48, repeat: Infinity, ease: 'linear' }}
          className="pointer-events-none absolute -top-36 -right-36 w-[28rem] h-[28rem] rounded-full border border-amber-500/15 dark:border-amber-400/10 border-dashed will-change-transform"
        />
        <motion.div
          aria-hidden="true"
          animate={{ rotate: -360 }}
          transition={{ duration: 60, repeat: Infinity, ease: 'linear' }}
          className="pointer-events-none absolute -bottom-44 -left-44 w-[32rem] h-[32rem] rounded-full border border-slate-400/20 dark:border-slate-700/30 will-change-transform"
        />

        <div className="relative z-10 flex items-center justify-between">
          <div className="lg:hidden inline-flex items-center bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 shadow-xs">
            <img
              src={GOETHE_ASSETS.logo}
              alt="Goethe Kolleg"
              referrerPolicy="no-referrer"
              className="h-6 w-auto object-contain"
            />
          </div>
          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>Authorized Staff Portal</span>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className="relative z-10 w-full max-w-md mx-auto my-8 space-y-6 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md p-6 sm:p-7 shadow-sm"
        >
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Sign in to Goethe Kolleg CRM
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Enter your staff credentials or select a role profile below to evaluate permissions.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Institutional Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@goethekolleg.com"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </motion.div>

        <div className="relative z-10 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
          <span>Goethe Kolleg Admissions Office</span>
          <span>goethekolleg.com</span>
        </div>
      </div>
    </div>
  );
};
