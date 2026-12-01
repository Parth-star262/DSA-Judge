'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Code2,
  BarChart3,
  ChevronRight,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  Terminal,
  Play,
  Bot,
  RefreshCw,
  Clock,
  Cpu,
  Layers,
} from 'lucide-react';

import LiveTheme from '@/components/LiveTheme';

type DemoLang = 'cpp' | 'python' | 'java';
type DemoState = 'idle' | 'queued' | 'running' | 'accepted';

interface CodeLine {
  tokens: Array<{ text: string; cls: string }>;
}

const DEMO_CODE_LINES: Record<DemoLang, { filename: string; lines: CodeLine[] }> = {
  cpp: {
    filename: 'two-sum.cpp',
    lines: [
      { tokens: [{ text: 'class ', cls: 'text-violet-400' }, { text: 'Solution ', cls: 'text-amber-300' }, { text: '{', cls: 'text-slate-400' }] },
      { tokens: [{ text: 'public:', cls: 'text-violet-400' }] },
      { tokens: [{ text: '  vector<int> ', cls: 'text-cyan-300' }, { text: 'twoSum', cls: 'text-indigo-300' }, { text: '(vector<int>& nums, int target) {', cls: 'text-slate-200' }] },
      { tokens: [{ text: '    unordered_map<int, int> ', cls: 'text-cyan-300' }, { text: 'seen;', cls: 'text-slate-200' }] },
      { tokens: [{ text: '    for ', cls: 'text-violet-400' }, { text: '(int i = 0; i < nums.size(); ++i) {', cls: 'text-slate-200' }] },
      { tokens: [{ text: '      int ', cls: 'text-cyan-300' }, { text: 'need = target - nums[i];', cls: 'text-slate-200' }] },
      { tokens: [{ text: '      if ', cls: 'text-violet-400' }, { text: '(seen.count(need)) ', cls: 'text-violet-400' }, { text: 'return ', cls: 'text-violet-400' }, { text: '{seen[need], i};', cls: 'text-emerald-300' }] },
      { tokens: [{ text: '      seen[nums[i]] = i;', cls: 'text-slate-300' }] },
      { tokens: [{ text: '    }', cls: 'text-slate-400' }] },
      { tokens: [{ text: '    return {};', cls: 'text-slate-400' }] },
      { tokens: [{ text: '  }', cls: 'text-slate-400' }] },
      { tokens: [{ text: '};', cls: 'text-slate-400' }] },
    ],
  },
  python: {
    filename: 'two_sum.py',
    lines: [
      { tokens: [{ text: 'def ', cls: 'text-violet-400' }, { text: 'two_sum', cls: 'text-indigo-300' }, { text: '(nums: list[int], target: int) -> list[int]:', cls: 'text-slate-200' }] },
      { tokens: [{ text: '    seen: dict[int, int] = {}', cls: 'text-cyan-300' }] },
      { tokens: [{ text: '    for ', cls: 'text-violet-400' }, { text: 'i, num ', cls: 'text-slate-200' }, { text: 'in ', cls: 'text-violet-400' }, { text: 'enumerate(nums):', cls: 'text-slate-200' }] },
      { tokens: [{ text: '        need = target - num', cls: 'text-slate-200' }] },
      { tokens: [{ text: '        if ', cls: 'text-violet-400' }, { text: 'need ', cls: 'text-slate-200' }, { text: 'in ', cls: 'text-violet-400' }, { text: 'seen:', cls: 'text-slate-200' }] },
      { tokens: [{ text: '            return ', cls: 'text-violet-400' }, { text: '[seen[need], i]', cls: 'text-emerald-300' }] },
      { tokens: [{ text: '        seen[num] = i', cls: 'text-slate-300' }] },
      { tokens: [{ text: '    return ', cls: 'text-violet-400' }, { text: '[]', cls: 'text-slate-400' }] },
    ],
  },
  java: {
    filename: 'Solution.java',
    lines: [
      { tokens: [{ text: 'class ', cls: 'text-violet-400' }, { text: 'Solution ', cls: 'text-amber-300' }, { text: '{', cls: 'text-slate-400' }] },
      { tokens: [{ text: '  public int[] ', cls: 'text-cyan-300' }, { text: 'twoSum', cls: 'text-indigo-300' }, { text: '(int[] nums, int target) {', cls: 'text-slate-200' }] },
      { tokens: [{ text: '    Map<Integer, Integer> seen = ', cls: 'text-slate-200' }, { text: 'new ', cls: 'text-violet-400' }, { text: 'HashMap<>();', cls: 'text-amber-300' }] },
      { tokens: [{ text: '    for ', cls: 'text-violet-400' }, { text: '(int i = 0; i < nums.length; i++) {', cls: 'text-slate-200' }] },
      { tokens: [{ text: '      int ', cls: 'text-cyan-300' }, { text: 'need = target - nums[i];', cls: 'text-slate-200' }] },
      { tokens: [{ text: '      if ', cls: 'text-violet-400' }, { text: '(seen.containsKey(need)) ', cls: 'text-slate-200' }, { text: 'return new int[]', cls: 'text-violet-400' }, { text: '{seen.get(need), i};', cls: 'text-emerald-300' }] },
      { tokens: [{ text: '      seen.put(nums[i], i);', cls: 'text-slate-300' }] },
      { tokens: [{ text: '    }', cls: 'text-slate-400' }] },
      { tokens: [{ text: '    return new int[0];', cls: 'text-slate-400' }] },
      { tokens: [{ text: '  }', cls: 'text-slate-400' }] },
      { tokens: [{ text: '}', cls: 'text-slate-400' }] },
    ],
  },
};

export default function HomePage() {
  const [demoLang, setDemoLang] = useState<DemoLang>('cpp');
  const [demoState, setDemoState] = useState<DemoState>('accepted');
  const [passedCount, setPassedCount] = useState(4);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const clearTimers = () => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
  };

  useEffect(() => () => clearTimers(), []);

  const handleRunDemo = () => {
    if (demoState === 'queued' || demoState === 'running') return;
    clearTimers();
    setDemoState('queued');
    setPassedCount(0);

    timersRef.current.push(
      setTimeout(() => {
        setDemoState('running');
        setPassedCount(2);
      }, 380),
      setTimeout(() => {
        setDemoState('accepted');
        setPassedCount(4);
      }, 1050)
    );
  };

  const capabilities = [
    { label: 'Execution Runtimes', val: '4 Languages', sub: 'C++17, Java, Python, Node.js' },
    { label: 'Live Verdict Stream', val: 'BullMQ + SSE', sub: 'Async queue with poll fallback' },
    { label: 'Complexity Engine', val: 'Time & Space', sub: 'Scaling benchmarks & static checks' },
    { label: 'AI Coaching Stack', val: 'Gemini 2.5', sub: 'With Groq Llama 3.1 fallback' },
  ];

  const features = [
    {
      title: 'Multi-Language Judge Engine',
      subtitle: 'Native compilation & isolated sandboxing',
      desc: 'Compile and evaluate C++, Java, Python, and JavaScript solutions inside isolated temporary directories with per-case timeouts, custom input runs, and structured failure diffs.',
      icon: Terminal,
      href: '/problems',
      cta: 'Browse Problems',
      accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
    },
    {
      title: 'AI Mock Technical Interviewer',
      subtitle: 'Adaptive multi-turn coding interviews',
      desc: 'Practice standard, topic-focused, theory, or code-review sessions. Get progressive hints, 9-dimension per-question scoring, and an end-of-session performance report.',
      icon: Bot,
      href: '/interview',
      cta: 'Launch Interview Coach',
      accent: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/25',
    },
    {
      title: '3-Tier Hints, Reviews & Debugging',
      subtitle: 'Targeted guidance without spoilers',
      desc: 'Unlock tiered problem hints, inspect editorials, request AI code reviews after verdicts, or run failure analysis directly on the first failing test case.',
      icon: Sparkles,
      href: '/problems',
      cta: 'Open Workspace',
      accent: 'text-amber-400 bg-amber-500/10 border-amber-500/25',
    },
    {
      title: 'Progress Heatmaps & Profile Sync',
      subtitle: 'Unified analytics across platforms',
      desc: 'Track solved streaks, weighted topic radar scores, earned badges, and submission diffs alongside synced LeetCode and Codeforces stats.',
      icon: BarChart3,
      href: '/profile',
      cta: 'View Dashboard',
      accent: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/25',
    },
  ];

  const topics = [
    'Arrays',
    'Strings',
    'Linked Lists',
    'Stacks & Queues',
    'Binary Search',
    'Sorting',
    'Recursion',
    'Dynamic Programming',
    'Trees',
    'Graphs',
    'Greedy',
    'Bit Manipulation',
  ];

  const activeDemo = DEMO_CODE_LINES[demoLang];

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#06070d] text-slate-100">
      <LiveTheme />

      {/* Hero Section */}
      <section className="relative z-10 pt-14 sm:pt-20 pb-16 px-4 sm:px-6 max-w-6xl mx-auto">
        <div className="flex flex-col items-center text-center">
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="inline-flex items-center gap-2 rounded-full border border-indigo-500/25 bg-indigo-500/10 px-4 py-1.5 mb-7 text-xs font-semibold text-indigo-200"
          >
            <Sparkles size={14} className="text-indigo-400" />
            <span>Online Code Judge, Complexity Analyzer & AI Interview Coach</span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.06 }}
            className="font-display text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight leading-[1.08] max-w-4xl text-white mb-6"
          >
            Master Algorithms With{' '}
            <span className="text-gradient-purple">
              Real Code Execution & AI Coaching
            </span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.12 }}
            className="text-base sm:text-lg text-slate-400 max-w-2xl mb-9 leading-relaxed"
          >
            Solve DSA challenges in a full Monaco workspace, stream live verdicts via BullMQ &amp; SSE, benchmark empirical time complexity, and practice mock technical interviews.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.18 }}
            className="flex flex-col sm:flex-row items-center justify-center gap-3.5 w-full sm:w-auto mb-14"
          >
            <Link href="/problems" className="btn-primary py-3 px-7 text-sm sm:text-base w-full sm:w-auto">
              <span>Start Solving Problems</span>
              <ChevronRight size={17} />
            </Link>
            <Link href="/interview" className="btn-ghost py-3 px-7 text-sm sm:text-base w-full sm:w-auto">
              <Bot size={17} className="text-indigo-400" />
              <span>Practice AI Mock Interview</span>
            </Link>
          </motion.div>
        </div>

        {/* Interactive IDE Sandbox Preview */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.24 }}
          className="glass-panel rounded-2xl border border-white/10 overflow-hidden shadow-2xl"
        >
          {/* Window Chrome */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-[#0c0f1b] border-b border-white/[0.08]">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
              </div>
              <span className="text-xs font-mono text-slate-400 flex items-center gap-1.5">
                <Terminal size={13} className="text-indigo-400" />
                {activeDemo.filename}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex items-center rounded-lg bg-[#06070d] p-0.5 border border-white/[0.08]">
                {(['cpp', 'python', 'java'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setDemoLang(lang)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                      demoLang === lang
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lang === 'cpp' ? 'C++17' : lang === 'python' ? 'Python' : 'Java'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleRunDemo}
                disabled={demoState === 'queued' || demoState === 'running'}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {demoState === 'queued' || demoState === 'running' ? (
                  <RefreshCw size={12} className="animate-spin" />
                ) : (
                  <Play size={12} className="fill-current" />
                )}
                {demoState === 'queued'
                  ? 'Queued...'
                  : demoState === 'running'
                  ? 'Judging...'
                  : 'Run Test Suite'}
              </button>
            </div>
          </div>

          {/* Editor + Verdict Split */}
          <div className="grid grid-cols-1 lg:grid-cols-[1.45fr_0.95fr]">
            {/* Syntax-colored Code Pane */}
            <div className="bg-[#070911] p-4 sm:p-5 overflow-x-auto border-b lg:border-b-0 lg:border-r border-white/[0.08]">
              <div className="font-mono text-xs sm:text-[13px] leading-6 min-w-[380px]">
                {activeDemo.lines.map((line, idx) => (
                  <div key={idx} className="flex items-start gap-4 px-1 rounded hover:bg-white/[0.02]">
                    <span className="w-5 text-right select-none text-slate-600 text-[11px] leading-6 shrink-0">
                      {idx + 1}
                    </span>
                    <span className="whitespace-pre">
                      {line.tokens.map((tok, tIdx) => (
                        <span key={tIdx} className={tok.cls}>
                          {tok.text}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Verdict Panel Preview */}
            <div className="bg-[#0a0c16] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Judge Verdict
                  </span>
                  {demoState === 'accepted' ? (
                    <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-xs font-bold border border-emerald-500/30 inline-flex items-center gap-1">
                      <CheckCircle2 size={12} /> ACCEPTED
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 text-xs font-bold border border-indigo-500/30 inline-flex items-center gap-1.5">
                      <Clock size={12} className="animate-spin" />
                      {demoState === 'queued' ? 'QUEUED' : 'RUNNING'}
                    </span>
                  )}
                </div>

                {/* Progress Bar */}
                <div className="mb-4">
                  <div className="flex justify-between text-xs text-slate-400 mb-1.5">
                    <span>Test cases passed</span>
                    <span className="font-mono font-semibold text-slate-200">{passedCount} / 4</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        demoState === 'accepted' ? 'bg-emerald-500' : 'bg-indigo-500'
                      }`}
                      style={{ width: `${(passedCount / 4) * 100}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-2 text-xs font-mono">
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06] text-slate-400">
                    <span>Time Complexity</span>
                    <span className="text-emerald-300 font-semibold">
                      {demoState === 'accepted' ? 'O(N) · Optimal' : 'Measuring...'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-white/[0.06] text-slate-400">
                    <span>Space Complexity</span>
                    <span className="text-indigo-300 font-semibold">
                      {demoState === 'accepted' ? 'O(N) · Static' : 'Analyzing...'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 text-slate-400">
                    <span>Delivery Transport</span>
                    <span className="text-slate-200">SSE Stream</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 text-indigo-300 font-medium">
                  <Cpu size={13} /> Sample Preview
                </span>
                <Link
                  href="/problems/two-sum"
                  className="text-slate-200 hover:text-white font-semibold inline-flex items-center gap-1"
                >
                  Open in Editor <ArrowRight size={12} />
                </Link>
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Capabilities Strip */}
      <section className="border-y border-white/[0.08] bg-[#090b13]/90 py-10 relative z-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-2 md:grid-cols-4 gap-6 sm:gap-8">
          {capabilities.map((item) => (
            <div key={item.label} className="text-center md:text-left">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {item.label}
              </div>
              <div className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
                {item.val}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">{item.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Feature Matrix Section */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-20 relative z-10">
        <div className="max-w-2xl mb-12">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-indigo-300 text-xs font-semibold uppercase tracking-wider">
            <Layers size={13} /> Core Platform
          </span>
          <h2 className="font-display text-3xl sm:text-4xl font-bold text-white mt-4 tracking-tight">
            Built for Focused Interview Preparation
          </h2>
          <p className="text-slate-400 text-base mt-2.5 leading-relaxed">
            Every workflow from writing your first solution to reviewing complexity trade-offs lives inside one consistent workspace.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {features.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
                className="glass-panel rounded-2xl p-6 sm:p-7 flex flex-col justify-between hover:border-indigo-500/35 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-3 mb-5">
                    <div className={`w-11 h-11 rounded-xl border flex items-center justify-center ${feat.accent}`}>
                      <Icon size={20} />
                    </div>
                    <span className="text-xs font-medium text-slate-400">{feat.subtitle}</span>
                  </div>

                  <h3 className="font-display text-xl font-bold text-white mb-2">{feat.title}</h3>
                  <p className="text-slate-400 text-sm leading-relaxed">{feat.desc}</p>
                </div>

                <div className="mt-6 pt-4 border-t border-white/[0.06]">
                  <Link
                    href={feat.href}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-300 hover:text-indigo-200 transition-colors"
                  >
                    {feat.cta} <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Topic Curriculum Strip */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-20 relative z-10">
        <div className="glass-panel rounded-2xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                Structured Topic Tracks
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Practice across foundational and interview-grade algorithm categories.
              </p>
            </div>
            <Link
              href="/problems"
              className="text-xs font-semibold text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1 shrink-0"
            >
              View all problems <ArrowRight size={13} />
            </Link>
          </div>

          <div className="flex flex-wrap gap-2">
            {topics.map((topic) => (
              <Link
                key={topic}
                href="/problems"
                className="px-3.5 py-2 rounded-lg bg-white/[0.03] hover:bg-indigo-500/15 border border-white/[0.08] hover:border-indigo-500/35 text-xs sm:text-sm font-medium text-slate-300 hover:text-white transition-colors"
              >
                {topic}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* System Architecture & Pipeline */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-20 relative z-10">
        <div className="glass-panel p-6 sm:p-10 rounded-2xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 mb-8 pb-8 border-b border-white/[0.08]">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                System Architecture
              </span>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-2">
                Asynchronous Judge Pipeline
              </h2>
              <p className="text-slate-400 text-sm mt-1.5 max-w-xl">
                Submissions are queued in Redis via BullMQ, executed by dedicated worker processes, and streamed back to the browser over SSE.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {['Next.js 16', 'TypeScript', 'Tailwind v4', 'Express.js', 'PostgreSQL', 'Prisma ORM', 'Redis + BullMQ', 'Gemini 2.5'].map(
                (tech) => (
                  <span
                    key={tech}
                    className="px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300 text-xs font-mono"
                  >
                    {tech}
                  </span>
                )
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                step: '01',
                title: 'Monaco Workspace',
                desc: 'Write solutions with starter templates, custom inputs, and keyboard shortcuts.',
              },
              {
                step: '02',
                title: 'Queue & SSE Stream',
                desc: 'Jobs enqueue in BullMQ and stream queued, judging, and final states via fetch SSE.',
              },
              {
                step: '03',
                title: 'Isolated Sandbox',
                desc: 'Temp-dir compilation and bounded execution across C++, Java, Python, and JS.',
              },
              {
                step: '04',
                title: 'Complexity & AI',
                desc: 'Scaling-input time estimation, static space checks, and Gemini/Groq code review.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="bg-white/[0.02] p-5 rounded-xl border border-white/[0.07]"
              >
                <span className="text-xs font-mono font-bold text-indigo-400">{item.step}</span>
                <h3 className="text-sm font-bold text-white mt-2 mb-1.5">{item.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-20 relative z-10">
        <div className="glass-panel p-8 sm:p-12 rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-950/40 via-[#0b0d17] to-slate-950 text-center">
          <h2 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight mb-3">
            Ready to Start Practicing?
          </h2>
          <p className="text-slate-300 text-sm sm:text-base max-w-xl mx-auto mb-7">
            Jump straight into the problem sheet or open a guided AI mock interview session.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/problems" className="btn-primary py-3 px-7 text-sm font-semibold">
              Explore Problems
            </Link>
            <Link href="/register" className="btn-ghost py-3 px-7 text-sm font-semibold">
              Create Free Account
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/[0.08] bg-[#05060b] py-10 px-4 sm:px-6 relative z-10">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6 text-xs text-slate-400">
          <div className="flex items-center gap-2.5">
            <Code2 size={16} className="text-indigo-400" />
            <span className="font-semibold text-slate-200">DSA Judge</span>
            <span className="text-slate-500">·</span>
            <span>Code Execution &amp; AI Interview Platform</span>
          </div>

          <nav className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/problems" className="hover:text-white transition-colors">
              Problems
            </Link>
            <Link href="/interview" className="hover:text-white transition-colors">
              AI Coach
            </Link>
            <Link href="/profile" className="hover:text-white transition-colors">
              Profile
            </Link>
            <Link href="/login" className="hover:text-white transition-colors">
              Sign In
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
