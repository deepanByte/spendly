/* No-Spend Challenge — frontend only demo.
   State lives in localStorage. No backend calls. */
(function () {
    'use strict';

    var STORAGE_KEY = 'spendly_nospend_v1';
    var MAX_AMOUNT = 100000000;
    var CATEGORIES = ['Shopping', 'Eating Out', 'Entertainment', 'Gaming', 'Caffeine & Snacks', 'Subscriptions', 'Travel & Outings', 'Other'];
    var ESSENTIALS = ['Food & Groceries', 'Medicine', 'Education', 'Rent', 'Transportation', 'Bills & Utilities'];
    var DONUT_COLORS = ['#f0b56b', '#8fcf9f', '#8fb2dd', '#f09a88', '#b9a3e3', '#e6d48a', '#7fd3d0', '#d8a0c4'];
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    var PRESETS = [
        { key: '3', days: 3, tag: 'Quick Challenge', desc: 'A short reset to prove you can pause impulse spending.', difficulty: 1, difficultyLabel: 'Easy', tone: 'green', icon: 'zap', categories: ['Eating Out', 'Caffeine & Snacks'] },
        { key: '7', days: 7, tag: 'Weekly Challenge', desc: 'One focused week to build a no-spend habit.', difficulty: 2, difficultyLabel: 'Moderate', tone: 'blue', icon: 'calendar-days', categories: ['Shopping', 'Eating Out', 'Entertainment'] },
        { key: '14', days: 14, tag: 'Habit Builder', desc: 'Two weeks to turn careful spending into a routine.', difficulty: 3, difficultyLabel: 'Challenging', tone: 'amber', icon: 'repeat', categories: ['Shopping', 'Eating Out', 'Gaming', 'Subscriptions'] },
        { key: '30', days: 30, tag: 'Monthly Challenge', desc: 'A full month of mindful spending and real savings.', difficulty: 4, difficultyLabel: 'Hard', tone: 'violet', icon: 'trophy', categories: ['Shopping', 'Eating Out', 'Entertainment', 'Gaming', 'Subscriptions'] },
        { key: 'custom', days: 0, tag: 'Custom Challenge', desc: 'Set your own duration, target and personal rules.', difficulty: 0, difficultyLabel: 'Flexible', tone: 'red', icon: 'sliders-horizontal', categories: ['Shopping'] }
    ];

    var BADGES = [
        { id: 'first', title: 'First Day Completed', desc: 'Complete your first daily check-in.', icon: 'flag', tone: 'green', test: function (s) { return s.loggedDays >= 1; }, progress: function (s) { return Math.min(s.loggedDays, 1) + '/1 check-in'; } },
        { id: 'streak3', title: '3-Day Streak', desc: 'Stay on track for 3 days in a row.', icon: 'flame', tone: 'amber', test: function (s) { return s.bestStreak >= 3; }, progress: function (s) { return Math.min(s.bestStreak, 3) + '/3 days'; } },
        { id: 'streak7', title: '7-Day Streak', desc: 'Stay on track for 7 days in a row.', icon: 'zap', tone: 'blue', test: function (s) { return s.bestStreak >= 7; }, progress: function (s) { return Math.min(s.bestStreak, 7) + '/7 days'; } },
        { id: 'streak14', title: '14-Day Champion', desc: 'Reach a 14-day no-spend streak.', icon: 'crown', tone: 'violet', test: function (s) { return s.bestStreak >= 14; }, progress: function (s) { return Math.min(s.bestStreak, 14) + '/14 days'; } },
        { id: 'streak30', title: '30-Day Legend', desc: 'Reach a 30-day no-spend streak.', icon: 'trophy', tone: 'red', test: function (s) { return s.bestStreak >= 30; }, progress: function (s) { return Math.min(s.bestStreak, 30) + '/30 days'; } },
        { id: 'saver', title: 'Savings Master', desc: 'Reach your savings target.', icon: 'gem', tone: 'green', test: function (s) { return s.targetReached; }, progress: function (s) { return Math.min(100, Math.round(s.targetPct)) + '% of target'; } }
    ];

    var state = null;
    var calMonth = null;
    var lastFocus = null;
    var confettiRaf = null;

    /* ---------------- helpers ---------------- */

    function $(sel, root) { return (root || document).querySelector(sel); }
    function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function fromIso(s) { var p = String(s).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
    function todayIso() { return iso(new Date()); }
    function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
    function dayNum(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
    function minDate(a, b) { return a <= b ? a : b; }
    function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
    function clampDate(d, lo, hi) { return d < lo ? lo : (d > hi ? hi : d); }
    function monthStart(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
    function prettyDate(v) {
        var d = typeof v === 'string' ? fromIso(v) : v;
        return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
    }

    function money(v) {
        var n = Number(v);
        if (!isFinite(n)) n = 0;
        var hasDecimals = Math.abs(n - Math.round(n)) > 0.004;
        return '\u20B9' + n.toLocaleString('en-IN', { maximumFractionDigits: hasDecimals ? 2 : 0 });
    }

    function numText(v) {
        var n = Number(v) || 0;
        return n % 1 === 0 ? String(n) : String(Math.round(n * 100) / 100);
    }

    function refreshIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    function showError(sel, msg) {
        var el = $(sel);
        if (!el) return;
        el.innerHTML = '<i data-lucide="circle-alert"></i><span>' + esc(msg) + '</span>';
        el.hidden = false;
        refreshIcons();
    }

    function hideError(sel) {
        var el = $(sel);
        if (el) el.hidden = true;
    }

    function toast(message, type) {
        type = type || 'info';
        var wrap = $('#np-toasts');
        if (!wrap) return;
        var el = document.createElement('div');
        el.className = 'np-toast np-toast-' + type;
        var icon = type === 'success' ? 'circle-check' : (type === 'error' ? 'circle-alert' : 'info');
        el.innerHTML = '<span class="np-toast-icon"><i data-lucide="' + icon + '"></i></span><p>' + esc(message) + '</p><button type="button" class="np-toast-close" aria-label="Dismiss"><i data-lucide="x"></i></button>';
        wrap.appendChild(el);
        refreshIcons();
        var remove = function () {
            if (!el.parentNode) return;
            el.classList.add('is-leaving');
            setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
        };
        el.querySelector('.np-toast-close').addEventListener('click', remove);
        setTimeout(remove, 3800);
    }

    /* ---------------- storage & seed ---------------- */

    function buildSeed() {
        var today = new Date();
        var start = addDays(today, -6);
        var key = function (offset) { return iso(addDays(start, offset)); };
        var days = {};
        days[key(0)] = { status: 'success', saved: 300, spent: 0, category: 'Shopping', note: 'Skipped an impulse cart.', checkedAt: Date.now() };
        days[key(1)] = { status: 'failed', saved: 0, spent: 220, category: '', note: 'Ordered takeaway after a long day.', checkedAt: Date.now() };
        days[key(2)] = { status: 'success', saved: 500, spent: 0, category: 'Eating Out', note: 'Cooked at home instead of eating out.', checkedAt: Date.now() };
        days[key(3)] = { status: 'rest', saved: 0, spent: 0, category: '', note: 'Family dinner was planned.', checkedAt: Date.now() };
        days[key(4)] = { status: 'success', saved: 380, spent: 0, category: 'Gaming', note: 'Held off on an in-game purchase.', checkedAt: Date.now() };
        days[key(5)] = { status: 'success', saved: 620, spent: 0, category: 'Shopping', note: 'Waited 24 hours and did not need it.', checkedAt: Date.now() };
        return {
            challenge: {
                id: 'demo-' + Date.now(),
                name: '14-Day Habit Builder',
                duration: 14,
                startDate: iso(start),
                target: 5000,
                baselineWeekly: 2100,
                categories: ['Shopping', 'Eating Out', 'Gaming', 'Subscriptions', 'Caffeine & Snacks'],
                rules: 'Wait 24 hours before any purchase over \u20B9500\nNo food delivery on weekdays\nNo in-game purchases',
                allowRestDays: true,
                status: 'active',
                endedOn: null,
                completedOn: null,
                counted: false
            },
            days: days,
            bests: { longestStreak: 3, bestSaved: 1800, mostSuccess: 4, completedCount: 0 },
            tab: 'overview'
        };
    }

    function loadState() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                var parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    if (!parsed.days) parsed.days = {};
                    if (!parsed.bests) parsed.bests = { longestStreak: 0, bestSaved: 0, mostSuccess: 0, completedCount: 0 };
                    if (!parsed.tab) parsed.tab = 'overview';
                    return parsed;
                }
            }
        } catch (e) { /* storage can fail; fall back to demo */ }
        return buildSeed();
    }

    function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    }

    function ensureStatus() {
        var ch = state.challenge;
        if (!ch) return;
        if (ch.status === 'active') {
            var end = iso(addDays(fromIso(ch.startDate), ch.duration - 1));
            if (todayIso() > end) {
                var hasCheckins = false;
                for (var i = 0; i < ch.duration; i++) {
                    if (state.days && state.days[iso(addDays(fromIso(ch.startDate), i))]) {
                        hasCheckins = true;
                        break;
                    }
                }
                if (hasCheckins) {
                    ch.status = 'completed';
                    ch.completedOn = end;
                } else {
                    ch.status = 'ended';
                    ch.endedOn = end;
                    ch.expiredWithoutCheckins = true;
                }
            }
        }
        if (ch.status === 'completed' && !ch.counted) {
            ch.counted = true;
            state.bests.completedCount = (state.bests.completedCount || 0) + 1;
        }
    }

    /* ---------------- stats ---------------- */

    function computeStats() {
        var ch = state.challenge;
        if (!ch) return null;
        var today = fromIso(todayIso());
        var start = fromIso(ch.startDate);
        var end = addDays(start, ch.duration - 1);
        var status = ch.status;
        var stop = end;
        if (status === 'ended' && ch.endedOn) stop = minDate(end, fromIso(ch.endedOn));

        var elapsed;
        if (status === 'completed') elapsed = ch.duration;
        else if (status === 'ended') elapsed = ch.expiredWithoutCheckins ? 0 : clamp(dayNum(stop) - dayNum(start) + 1, 0, ch.duration);
        else elapsed = clamp(dayNum(minDate(today, end)) - dayNum(start) + 1, 0, ch.duration);

        var completionPct = ch.duration > 0 ? Math.round(elapsed / ch.duration * 100) : 0;
        var remaining = status === 'active' ? Math.max(0, ch.duration - elapsed) : 0;

        var successDays = 0, failedDays = 0, restDays = 0, missedDays = 0, loggedDays = 0, saved = 0, spent = 0;
        var bestStreak = 0, run = 0, cumulative = 0;
        var catTotals = {};
        var rows = [];
        var tIso = todayIso();

        for (var i = 0; i < ch.duration; i++) {
            var d = addDays(start, i);
            var key = iso(d);
            var row = state.days[key] || null;
            if (row) {
                loggedDays++;
                if (row.status === 'success') {
                    var amt = Number(row.saved) || 0;
                    successDays++;
                    saved += amt;
                    run++;
                    if (run > bestStreak) bestStreak = run;
                    if (amt > 0) {
                        var cat = row.category || 'Other';
                        catTotals[cat] = (catTotals[cat] || 0) + amt;
                    }
                } else if (row.status === 'failed') {
                    failedDays++;
                    spent += Number(row.spent) || 0;
                    run = 0;
                } else if (row.status === 'rest') {
                    restDays++;
                }
            } else {
                run = 0;
                if (status === 'active') {
                    if (key < tIso) missedDays++;
                } else if (dayNum(d) <= dayNum(stop)) {
                    missedDays++;
                }
            }
            cumulative += row && row.status === 'success' ? (Number(row.saved) || 0) : 0;
            rows.push({ index: i + 1, date: key, cumulative: cumulative, row: row });
        }

        var streak = 0;
        var cursor = null;
        if (status === 'active') {
            if (dayNum(today) >= dayNum(start)) {
                cursor = minDate(today, end);
                if (iso(cursor) === tIso && !state.days[iso(cursor)]) cursor = addDays(cursor, -1);
            }
        } else {
            cursor = stop;
        }
        if (cursor) {
            while (dayNum(cursor) >= dayNum(start)) {
                var r = state.days[iso(cursor)];
                if (!r) break;
                if (r.status === 'rest') { cursor = addDays(cursor, -1); continue; }
                if (r.status === 'success') { streak++; cursor = addDays(cursor, -1); continue; }
                break;
            }
        }

        var target = Number(ch.target) || 0;
        var targetPct = target > 0 ? (saved / target * 100) : 0;
        var targetReached = target > 0 && saved >= target;
        var baseline = Number(ch.baselineWeekly) || 0;
        var beforeSpend = baseline > 0 ? baseline / 7 * elapsed : 0;
        var duringSpend = spent;
        var reductionPct = beforeSpend > 0 ? Math.round((beforeSpend - duringSpend) / beforeSpend * 100) : null;
        var yearly = elapsed > 0 ? saved / elapsed * 365 : 0;
        var todayRow = state.days[tIso] || null;
        var inRange = dayNum(today) >= dayNum(start) && dayNum(today) <= dayNum(end);
        var canCheckin = status === 'active' && inRange;

        var cats = Object.keys(catTotals).map(function (name) {
            return { name: name, amount: catTotals[name], pct: saved > 0 ? Math.round(catTotals[name] / saved * 100) : 0 };
        }).sort(function (a, b) { return b.amount - a.amount; });

        return {
            start: start, end: end, endIso: iso(end), stop: stop,
            duration: ch.duration, status: status,
            elapsed: elapsed, remaining: remaining, completionPct: completionPct,
            successDays: successDays, failedDays: failedDays, restDays: restDays, missedDays: missedDays, loggedDays: loggedDays,
            saved: saved, spent: spent, streak: streak, bestStreak: bestStreak,
            target: target, targetPct: targetPct, targetReached: targetReached,
            beforeSpend: beforeSpend, duringSpend: duringSpend, reductionPct: reductionPct, yearly: yearly,
            todayRow: todayRow, canCheckin: canCheckin, rows: rows, categories: cats
        };
    }

    function motivationText(s) {
        var ch = state.challenge;
        if (!ch) return '';
        if (ch.status === 'completed') return 'You finished the challenge. Every mindful choice added up to ' + money(s.saved) + ' saved.';
        if (ch.status === 'ended') return 'Every no-spend day still counts. You saved ' + money(s.saved) + '. Ready for another round?';
        if (s.elapsed === 0) return 'Your challenge starts on ' + prettyDate(ch.startDate) + '. Set aside your triggers and get ready.';
        var row = state.days[todayIso()];
        if (row) {
            if (row.status === 'success') {
                if (s.streak >= 2) return 'You stayed on track today. That is ' + s.streak + ' no-spend days in a row \u2014 keep the momentum!';
                return 'You stayed on track today. Small steps build strong habits.';
            }
            if (row.status === 'failed') return 'One slip does not undo your progress. Start fresh tomorrow.';
            if (row.status === 'rest') return 'Rest days are part of the plan. Come back strong tomorrow.';
        }
        if (s.targetReached) return 'Target reached! Every extra no-spend day is a bonus.';
        if (s.completionPct >= 75) return 'The finish line is close. Protect your streak and finish strong.';
        if (s.completionPct >= 50) return 'You are past halfway. Keep going \u2014 your future self will thank you.';
        if (s.streak >= 3) return 'A ' + s.streak + '-day streak is something to be proud of. Keep it alive.';
        return 'Today is a new chance to spend less. Check in when you are ready.';
    }

    /* ---------------- rendering ---------------- */

    function statCard(icon, label, value, note, tone) {
        return '<article class="np-card np-stat-card np-tone-' + (tone || 'amber') + '">' +
            '<span class="np-stat-icon"><i data-lucide="' + icon + '"></i></span>' +
            '<span class="np-stat-label">' + esc(label) + '</span>' +
            '<strong class="np-stat-value">' + esc(value) + '</strong>' +
            '<span class="np-stat-note">' + esc(note) + '</span></article>';
    }

    function emptyState(icon, title, text, extra) {
        return '<div class="np-empty' + (extra && extra.indexOf('button') !== -1 ? '' : ' np-empty-inline') + '">' +
            '<span class="np-empty-icon"><i data-lucide="' + icon + '"></i></span>' +
            '<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' + (extra || '') + '</div>';
    }

    function renderOverview(stats) {
        var head = $('#np-overview-head');
        if (head) {
            head.innerHTML = '<div class="np-page-head">' +
                '<div>' +
                '<span class="np-eyebrow"><i data-lucide="target"></i> No-Spend Challenge</span>' +
                '<h1 class="np-title">No-Spend Challenge</h1>' +
                '<p class="np-subtitle">Spend smarter. Save more. Build better habits.</p>' +
                '</div>' +
                '<button type="button" class="btn-primary np-btn" id="np-start-new"><i data-lucide="plus"></i> Start New Challenge</button>' +
                '</div>';
        }

        var ch = state.challenge;
        var active = ch && ch.status === 'active';
        var statsWrap = $('#np-stats');
        if (statsWrap) {
            statsWrap.innerHTML = [
                statCard('trophy', 'Active Challenge', active ? ch.duration + ' Days' : (ch && ch.status === 'completed' ? 'Completed' : '\u2014'), active ? ch.name : (ch && ch.status === 'completed' ? 'Great work on finishing!' : 'No active challenge'), 'amber'),
                statCard('calendar-check', 'Days Completed', stats ? stats.loggedDays + ' / ' + stats.duration : '0', stats && stats.successDays ? stats.successDays + ' no-spend day' + (stats.successDays === 1 ? '' : 's') : 'Check in to start counting', 'green'),
                statCard('flame', 'Current Streak', stats ? stats.streak + ' day' + (stats.streak === 1 ? '' : 's') : '0 days', stats ? 'Best streak: ' + stats.bestStreak + ' day' + (stats.bestStreak === 1 ? '' : 's') : 'Stay on track to build one', 'red'),
                statCard('wallet', 'Total Money Saved', stats ? money(stats.saved) : money(0), ch ? 'Target: ' + money(ch.target) : 'Start saving today', 'blue')
            ].join('');
        }

        renderActiveCard(stats);

        var choices = $('#np-choices');
        if (choices && !choices.dataset.rendered) {
            choices.innerHTML = PRESETS.map(presetCardHtml).join('');
            choices.dataset.rendered = '1';
        }
    }

    function presetCardHtml(p) {
        var dots = [1, 2, 3, 4].map(function (n) {
            return '<i class="np-diff-dot' + (n <= p.difficulty ? ' is-on' : '') + '"></i>';
        }).join('');
        return '<article class="np-card np-choice-card">' +
            '<div class="np-choice-top">' +
            '<span class="np-choice-icon np-tone-' + p.tone + '"><i data-lucide="' + p.icon + '"></i></span>' +
            '<span class="np-choice-tag">' + esc(p.tag) + '</span>' +
            '</div>' +
            '<h3 class="np-choice-title">' + (p.days ? p.days + ' Days' : 'Custom') + '</h3>' +
            '<p class="np-choice-desc">' + esc(p.desc) + '</p>' +
            '<div class="np-choice-meta">' +
            '<span><i data-lucide="clock"></i> ' + (p.days ? p.days + ' days' : '1\u2013365 days') + '</span>' +
            '<span class="np-diff">' + dots + '<em>' + esc(p.difficultyLabel) + '</em></span>' +
            '</div>' +
            '<button type="button" class="np-choice-btn" data-start-preset="' + p.key + '">Start Challenge <i data-lucide="arrow-right"></i></button>' +
            '</article>';
    }

    function renderActiveCard(stats) {
        var wrap = $('#np-active');
        if (!wrap) return;
        var ch = state.challenge;

        if (!ch) {
            wrap.innerHTML = '<div class="np-card np-empty np-active-empty">' +
                '<span class="np-empty-icon"><i data-lucide="trophy"></i></span>' +
                '<h3>No active challenge yet</h3>' +
                '<p>Choose a challenge below, set your rules, and start saving. Essential spending like food, medicine, rent and transport is always allowed.</p>' +
                '<button type="button" class="btn-primary np-btn" data-go-choices><i data-lucide="arrow-right"></i> Choose a Challenge</button>' +
                '</div>';
            return;
        }
        if (!stats) return;

        var status = ch.status;
        var statusLabel = status === 'active' ? 'Active' : (status === 'completed' ? 'Completed' : (ch.expiredWithoutCheckins ? 'Ended' : 'Ended early'));
        var statusTone = status === 'active' ? 'green' : (status === 'completed' ? 'amber' : 'grey');
        var R = 52;
        var C = 2 * Math.PI * R;
        var pct = clamp(stats.completionPct, 0, 100);
        var ringOffset = C * (1 - pct / 100);
        var targetBar = clamp(Math.round(stats.targetPct), 0, 100);
        var remainingTarget = Math.max(0, Number(ch.target) - stats.saved);
        var start = fromIso(ch.startDate), end = addDays(start, ch.duration - 1);
        var statusLine = status === 'active' && todayIso() < ch.startDate
            ? '<div class="np-start-note"><i data-lucide="clock"></i> Starts on ' + prettyDate(ch.startDate) + '</div>' : '';

        var actions;
        if (status === 'active') {
            actions = '<button type="button" class="btn-primary np-btn np-checkin-btn" id="np-open-checkin" ' + (stats.canCheckin ? '' : 'disabled') + '>' +
                '<i data-lucide="' + (stats.todayRow ? 'pencil' : 'calendar-check') + '"></i> ' +
                (stats.todayRow ? "Update Today's Check-in" : 'Daily Check-in') + '</button>' +
                '<button type="button" class="np-btn-quiet" id="np-end-challenge"><i data-lucide="flag"></i> End challenge</button>';
        } else {
            actions = '<button type="button" class="btn-primary np-btn" id="np-start-new-2"><i data-lucide="plus"></i> Start New Challenge</button>';
        }

        wrap.innerHTML = '<article class="np-card np-active-card">' +
            '<div class="np-active-grid">' +
            '<div class="np-ring-wrap" role="img" aria-label="' + pct + '% of challenge complete">' +
            '<svg class="np-ring" viewBox="0 0 120 120" aria-hidden="true">' +
            '<circle class="np-ring-bg" cx="60" cy="60" r="' + R + '"></circle>' +
            '<circle class="np-ring-fill" cx="60" cy="60" r="' + R + '" style="stroke-dasharray:' + C.toFixed(2) + ';stroke-dashoffset:' + ringOffset.toFixed(2) + '"></circle>' +
            '</svg>' +
            '<div class="np-ring-center"><strong>' + pct + '%</strong><span>complete</span></div>' +
            '</div>' +
            '<div class="np-active-main">' +
            '<div class="np-active-head">' +
            '<span class="np-pill np-pill-' + statusTone + '">' + statusLabel + '</span>' +
            '<h2 class="np-active-title">' + esc(ch.name) + '</h2>' +
            '<p class="np-active-meta">' + ch.duration + '-day challenge \u00B7 ' + prettyDate(start) + ' \u2013 ' + prettyDate(end) + '</p>' +
            statusLine +
            '</div>' +
            '<div class="np-mini-grid">' +
            '<div class="np-mini"><span>Days completed</span><strong>' + stats.loggedDays + '<em> / ' + stats.duration + '</em></strong></div>' +
            '<div class="np-mini"><span>Days remaining</span><strong>' + stats.remaining + '</strong></div>' +
            '<div class="np-mini"><span>Current streak</span><strong>' + stats.streak + '<em> day' + (stats.streak === 1 ? '' : 's') + '</em></strong></div>' +
            '<div class="np-mini"><span>Money saved</span><strong>' + money(stats.saved) + '</strong></div>' +
            '</div>' +
            '<div class="np-target-block">' +
            '<div class="np-target-top"><span>Savings target</span><strong>' + money(stats.saved) + ' <em>of ' + money(ch.target) + '</em></strong></div>' +
            '<div class="np-bar"><div class="np-bar-fill np-bar-amber" style="width:' + targetBar + '%"></div></div>' +
            '<div class="np-target-foot"><span>' + (remainingTarget > 0 ? money(remainingTarget) + ' to go' : 'Target reached!') + '</span><span>' + Math.round(stats.targetPct) + '%</span></div>' +
            '</div>' +
            '<div class="np-motivation"><i data-lucide="sparkles"></i><p>' + esc(motivationText(stats)) + '</p></div>' +
            '<div class="np-active-actions">' + actions + '</div>' +
            '</div>' +
            '</div>' +
            '</article>';
    }

    function renderCalendar(stats) {
        var wrap = $('#np-calendar');
        if (!wrap) return;
        var ch = state.challenge;
        var today = new Date();
        var tIso = todayIso();
        var start = null, end = null;
        if (ch) {
            start = fromIso(ch.startDate);
            end = addDays(start, ch.duration - 1);
        }
        if (!calMonth) {
            if (ch) {
                if (ch.status === 'active') calMonth = monthStart(clampDate(today, start, end));
                else {
                    var anchor = ch.completedOn || ch.endedOn ? fromIso(ch.completedOn || ch.endedOn) : end;
                    calMonth = monthStart(clampDate(anchor, start, end));
                }
            } else {
                calMonth = monthStart(today);
            }
        }
        var firstMonth = start ? monthStart(start) : null;
        var lastMonth = end ? monthStart(end) : null;
        if (firstMonth && calMonth < firstMonth) calMonth = new Date(firstMonth.getTime());
        if (lastMonth && calMonth > lastMonth) calMonth = new Date(lastMonth.getTime());

        var canPrev = firstMonth ? calMonth > firstMonth : false;
        var canNext = lastMonth ? calMonth < lastMonth : false;
        var year = calMonth.getFullYear();
        var month = calMonth.getMonth();
        var label = MONTHS[month] + ' ' + year;
        var firstDay = new Date(year, month, 1);
        var offset = (firstDay.getDay() + 6) % 7;
        var daysInMonth = new Date(year, month + 1, 0).getDate();

        var cells = '';
        for (var b = 0; b < offset; b++) cells += '<span class="np-cal-blank" aria-hidden="true"></span>';
        for (var day = 1; day <= daysInMonth; day++) {
            var d = new Date(year, month, day);
            var key = iso(d);
            var status = 'outside';
            var clickable = false;
            if (ch && start && end && dayNum(d) >= dayNum(start) && dayNum(d) <= dayNum(end)) {
                clickable = true;
                var row = state.days[key];
                if (row) status = row.status;
                else if (key === tIso) status = 'today';
                else if (ch.status !== 'active' && ch.endedOn && key > ch.endedOn) status = 'upcoming';
                else if (key > tIso) status = 'upcoming';
                else status = 'missed';
            }
            var cls = 'np-cal-cell np-cal-' + status + (key === tIso ? ' is-today' : '');
            var inner = '<span class="np-cal-num">' + day + '</span>' + (clickable ? '<span class="np-cal-dot" aria-hidden="true"></span>' : '');
            if (clickable) {
                cells += '<button type="button" class="' + cls + '" data-cal-date="' + key + '" aria-label="' + prettyDate(d) + '">' + inner + '</button>';
            } else {
                cells += '<div class="' + cls + '">' + inner + '</div>';
            }
        }
        var total = offset + daysInMonth;
        var tail = (7 - (total % 7)) % 7;
        for (var t = 0; t < tail; t++) cells += '<span class="np-cal-blank" aria-hidden="true"></span>';

        var weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (w) {
            return '<div class="np-cal-wd">' + w + '</div>';
        }).join('');

        var footNote = '';
        if (!ch) footNote = '<div class="np-empty-note"><i data-lucide="calendar"></i><span>Start a challenge to fill your calendar with no-spend days.</span></div>';

        wrap.innerHTML = '<div class="np-card np-cal-card">' +
            '<div class="np-cal-head">' +
            '<div><h2 class="np-card-title">Challenge calendar</h2><p class="np-card-sub">Click any date in your challenge to see its check-in details.</p></div>' +
            '<div class="np-cal-controls">' +
            '<button type="button" class="np-icon-btn" data-cal-nav="-1" aria-label="Previous month"' + (canPrev ? '' : ' disabled') + '><i data-lucide="chevron-left"></i></button>' +
            '<span class="np-cal-month">' + label + '</span>' +
            '<button type="button" class="np-icon-btn" data-cal-nav="1" aria-label="Next month"' + (canNext ? '' : ' disabled') + '><i data-lucide="chevron-right"></i></button>' +
            '<button type="button" class="np-icon-btn np-icon-btn-wide" data-cal-today>Today</button>' +
            '</div>' +
            '</div>' +
            '<div class="np-cal-legend">' +
            '<span><i class="np-legend-dot np-legend-success"></i>Successful</span>' +
            '<span><i class="np-legend-dot np-legend-failed"></i>Unsuccessful</span>' +
            '<span><i class="np-legend-dot np-legend-rest"></i>Rest day</span>' +
            '<span><i class="np-legend-dot np-legend-upcoming"></i>Upcoming</span>' +
            '</div>' +
            '<div class="np-cal-grid" role="grid" aria-label="Challenge calendar">' + weekdays + cells + '</div>' +
            footNote +
            '</div>';
    }

    function donutSvg(cats, total) {
        var R = 54, C = 2 * Math.PI * R;
        var offset = 0;
        var segs = '';
        cats.forEach(function (c, i) {
            var frac = total > 0 ? c.amount / total : 0;
            var len = frac * C;
            segs += '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + DONUT_COLORS[i % DONUT_COLORS.length] + '" stroke-width="16" ' +
                'stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" ' +
                'transform="rotate(-90 70 70)" class="np-donut-seg"><title>' + esc(c.name) + ': ' + money(c.amount) + '</title></circle>';
            offset += len;
        });
        return '<svg viewBox="0 0 140 140" class="np-donut" role="img" aria-label="Category-wise savings">' + segs +
            '<text x="70" y="68" text-anchor="middle" class="np-donut-total">' + esc(money(total)) + '</text>' +
            '<text x="70" y="84" text-anchor="middle" class="np-donut-cap">saved</text></svg>';
    }

    function progressChartSvg(stats) {
        var W = 640, H = 230, padL = 54, padR = 16, padT = 18, padB = 30;
        var n = stats.rows.length;
        var maxVal = Math.max(stats.target || 0, stats.saved || 0, 1) * 1.15;
        var innerW = W - padL - padR;
        var innerH = H - padT - padB;
        function x(i) { return padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW); }
        function y(v) { return H - padB - (v / maxVal) * innerH; }

        var pts = stats.rows.map(function (r, i) { return [x(i), y(r.cumulative)]; });
        var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
        var area = line + ' L ' + x(n - 1).toFixed(1) + ' ' + y(0).toFixed(1) + ' L ' + x(0).toFixed(1) + ' ' + y(0).toFixed(1) + ' Z';

        var grid = '';
        [0, 0.5, 1].forEach(function (f) {
            var val = maxVal * f;
            grid += '<line class="np-grid-line" x1="' + padL + '" y1="' + y(val).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(val).toFixed(1) + '"></line>';
            grid += '<text class="np-axis-text" x="' + (padL - 8) + '" y="' + (y(val) + 3).toFixed(1) + '" text-anchor="end">' + esc(money(val)) + '</text>';
        });

        var targetY = y(stats.target || 0).toFixed(1);
        var targetLine = '<line class="np-target-line" x1="' + padL + '" y1="' + targetY + '" x2="' + (W - padR) + '" y2="' + targetY + '"></line>' +
            '<text class="np-target-label" x="' + (W - padR) + '" y="' + (Number(targetY) - 6).toFixed(1) + '" text-anchor="end">Target ' + esc(money(stats.target || 0)) + '</text>';

        var dots = '';
        stats.rows.forEach(function (r, i) {
            if (!r.row) return;
            dots += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(r.cumulative).toFixed(1) + '" r="' + (r.row.status === 'success' ? 4 : 3) + '" ' +
                'class="np-line-dot np-line-dot-' + r.row.status + '"><title>Day ' + r.index + ': ' + money(r.cumulative) + ' saved</title></circle>';
        });

        var xLabels = '';
        var step = Math.max(1, Math.ceil(n / 7));
        stats.rows.forEach(function (r, i) {
            if (i % step === 0 || i === n - 1) {
                xLabels += '<text class="np-axis-text" x="' + x(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">Day ' + r.index + '</text>';
            }
        });

        return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="np-chart" role="img" aria-label="Challenge progress chart">' +
            grid + targetLine +
            '<path class="np-line-area" d="' + area + '"></path>' +
            '<path class="np-line" d="' + line + '"></path>' +
            dots + xLabels + '</svg>';
    }

    function renderInsights(stats) {
        var wrap = $('#np-insights');
        if (!wrap) return;
        var head = '<div class="np-panel-head"><div><h2 class="np-panel-title">Spending insights</h2><p class="np-panel-sub">See how your no-spend days are adding up.</p></div></div>';

        if (!stats || !state.challenge) {
            wrap.innerHTML = head + '<div class="np-empty">' +
                '<span class="np-empty-icon"><i data-lucide="chart-column"></i></span>' +
                '<h3>No insights yet</h3>' +
                '<p>Start a challenge and complete daily check-ins to unlock charts and comparisons.</p>' +
                '<button type="button" class="btn-primary np-btn" data-go-choices><i data-lucide="plus"></i> Start a Challenge</button>' +
                '</div>';
            return;
        }

        var ch = state.challenge;
        var targetPctShown = Math.min(100, Math.round(stats.targetPct));
        var summary = '<div class="np-stats-grid">' +
            statCard('wallet', 'Total money saved', money(stats.saved), 'Across ' + stats.loggedDays + ' check-in' + (stats.loggedDays === 1 ? '' : 's'), 'green') +
            statCard('sparkles', 'Estimated yearly savings', money(stats.yearly), 'Based on ' + stats.elapsed + ' day' + (stats.elapsed === 1 ? '' : 's') + ' of progress', 'amber') +
            statCard('circle-x', 'Unnecessary purchases', money(stats.spent), stats.failedDays + ' slip' + (stats.failedDays === 1 ? '' : 's') + ' recorded', 'red') +
            statCard('target', 'Target progress', targetPctShown + '%', money(stats.saved) + ' of ' + money(ch.target), 'blue') +
            '</div>';

        var catBody;
        if (stats.categories.length) {
            catBody = '<div class="np-cat-wrap">' +
                '<div class="np-donut-wrap">' + donutSvg(stats.categories, stats.saved) + '</div>' +
                '<ul class="np-donut-legend">' + stats.categories.map(function (c, i) {
                    return '<li><i class="np-legend-dot" style="background:' + DONUT_COLORS[i % DONUT_COLORS.length] + '"></i><span>' + esc(c.name) + '</span><strong>' + money(c.amount) + '</strong><em>' + c.pct + '%</em></li>';
                }).join('') + '</ul></div>';
        } else {
            catBody = emptyState('chart-pie', 'No category savings yet', 'Pick a category when you save money in a daily check-in.');
        }

        var maxCompare = Math.max(stats.beforeSpend, stats.duringSpend, 1);
        var beforeW = stats.beforeSpend > 0 ? clamp(Math.round(stats.beforeSpend / maxCompare * 100), 6, 100) : 0;
        var duringW = stats.duringSpend > 0 ? clamp(Math.round(stats.duringSpend / maxCompare * 100), 6, 100) : 0;
        var compareNote, compareIcon;
        if (stats.beforeSpend <= 0) {
            compareNote = 'Add your usual weekly spend in the challenge setup to see a before and during comparison.';
            compareIcon = 'info';
        } else if (stats.reductionPct >= 0) {
            compareNote = 'You spent ' + stats.reductionPct + '% less than your usual pace over ' + stats.elapsed + ' day' + (stats.elapsed === 1 ? '' : 's') + '.';
            compareIcon = 'trending-down';
        } else {
            compareNote = 'You spent ' + Math.abs(stats.reductionPct) + '% more than your usual pace. Use this to adjust your plan.';
            compareIcon = 'info';
        }
        var compareBody = '<div class="np-compare">' +
            '<div class="np-compare-row">' +
            '<div class="np-compare-top"><span>Before challenge (typical)</span><strong>' + money(stats.beforeSpend) + '</strong></div>' +
            '<div class="np-bar np-bar-lg"><div class="np-bar-fill np-bar-blue" style="width:' + beforeW + '%"></div></div>' +
            '</div>' +
            '<div class="np-compare-row">' +
            '<div class="np-compare-top"><span>During challenge</span><strong>' + money(stats.duringSpend) + '</strong></div>' +
            '<div class="np-bar np-bar-lg"><div class="np-bar-fill np-bar-red" style="width:' + duringW + '%"></div></div>' +
            '</div>' +
            '<p class="np-compare-note"><i data-lucide="' + compareIcon + '"></i><span>' + esc(compareNote) + '</span></p>' +
            '</div>';

        var barsBody;
        if (stats.saved > 0) {
            var maxSaved = Math.max.apply(null, stats.rows.map(function (r) {
                return r.row && r.row.status === 'success' ? (Number(r.row.saved) || 0) : 0;
            }).concat([1]));
            var bars = stats.rows.map(function (r) {
                var savedAmt = r.row && r.row.status === 'success' ? (Number(r.row.saved) || 0) : 0;
                var h = Math.round(savedAmt / maxSaved * 100);
                var cls = r.row ? 'np-bar-' + r.row.status : (r.date < todayIso() ? 'np-bar-missed' : 'np-bar-upcoming');
                var tip = 'Day ' + r.index + ' \u00B7 ' + prettyDate(r.date) + ' \u00B7 ' +
                    (r.row ? (r.row.status === 'failed' ? 'Spent ' + money(r.row.spent) : (r.row.status === 'rest' ? 'Rest day' : 'Saved ' + money(savedAmt))) : 'No check-in');
                return '<div class="np-bar-col" title="' + esc(tip) + '">' +
                    '<div class="np-bar-track"><div class="np-bar-fill ' + cls + '" style="height:' + (savedAmt > 0 ? Math.max(h, 5) : 0) + '%"></div></div>' +
                    '<span class="np-bar-label">' + r.index + '</span></div>';
            }).join('');
            barsBody = '<div class="np-bars-scroll"><div class="np-bars" style="min-width:' + Math.max(260, stats.rows.length * 26) + 'px">' + bars + '</div></div>' +
                '<p class="np-card-sub">Hover a bar to see the day, date and amount.</p>';
        } else {
            barsBody = emptyState('chart-column', 'No daily savings yet', 'Complete a check-in with an amount saved to see your daily bars.');
        }

        var progressBody = '<div class="np-chart-wrap">' + progressChartSvg(stats) + '</div>' +
            '<div class="np-chart-legend">' +
            '<span><i class="np-legend-dot" style="background:var(--np-green)"></i>Saved so far</span>' +
            '<span><i class="np-legend-dot" style="background:var(--accent)"></i>Savings target</span>' +
            '</div>';

        wrap.innerHTML = head + summary +
            '<div class="np-insight-grid">' +
            '<article class="np-card np-insight-card"><h3 class="np-card-title">Category-wise savings</h3><p class="np-card-sub">Where your avoided spending comes from.</p>' + catBody + '</article>' +
            '<article class="np-card np-insight-card"><h3 class="np-card-title">Before vs during challenge</h3><p class="np-card-sub">Your usual pace compared with this challenge.</p>' + compareBody + '</article>' +
            '<article class="np-card np-insight-card np-span-2"><h3 class="np-card-title">Daily savings</h3><p class="np-card-sub">Money you avoided spending each day of the challenge.</p>' + barsBody + '</article>' +
            '<article class="np-card np-insight-card np-span-2"><h3 class="np-card-title">Challenge progress</h3><p class="np-card-sub">Cumulative savings toward your target.</p>' + progressBody + '</article>' +
            '</div>';
    }

    function renderAchievements(stats) {
        var wrap = $('#np-achievements');
        if (!wrap) return;
        var unlockedCount = stats ? BADGES.filter(function (b) { return b.test(stats); }).length : 0;
        var cards = BADGES.map(function (b) {
            var ok = stats ? !!b.test(stats) : false;
            var prog = stats ? b.progress(stats) : 'Locked';
            return '<article class="np-badge np-tone-' + b.tone + ' ' + (ok ? 'is-unlocked' : 'is-locked') + '">' +
                '<span class="np-badge-icon"><i data-lucide="' + b.icon + '"></i>' + (ok ? '' : '<span class="np-badge-lock"><i data-lucide="lock"></i></span>') + '</span>' +
                '<div class="np-badge-body"><h3>' + esc(b.title) + '</h3><p>' + esc(b.desc) + '</p>' +
                '<span class="np-badge-state">' + (ok ? '<i data-lucide="circle-check"></i> Unlocked' : esc(prog)) + '</span></div>' +
                '</article>';
        }).join('');
        var bests = state.bests || {};
        wrap.innerHTML = '<div class="np-panel-head">' +
            '<div><h2 class="np-panel-title">Achievements</h2><p class="np-panel-sub">Earn badges as your streak and savings grow.</p></div>' +
            '<span class="np-pill np-pill-amber">' + unlockedCount + ' / ' + BADGES.length + ' unlocked</span>' +
            '</div>' +
            '<div class="np-badge-grid">' + cards + '</div>' +
            '<div class="np-card"><h3 class="np-card-title">Personal bests</h3>' +
            '<div class="np-bests-grid">' +
            '<div><span>Longest streak</span><strong>' + (bests.longestStreak || 0) + ' day' + ((bests.longestStreak || 0) === 1 ? '' : 's') + '</strong></div>' +
            '<div><span>Best saved in a challenge</span><strong>' + money(bests.bestSaved || 0) + '</strong></div>' +
            '<div><span>Most no-spend days</span><strong>' + (bests.mostSuccess || 0) + '</strong></div>' +
            '<div><span>Challenges completed</span><strong>' + (bests.completedCount || 0) + '</strong></div>' +
            '</div></div>';
    }

    function renderSidebar() {
        var tab = state.tab || 'overview';
        $all('[data-tab]').forEach(function (el) {
            var on = el.getAttribute('data-tab') === tab;
            el.classList.toggle('is-active', on);
            if (on) el.setAttribute('aria-current', 'page');
            else el.removeAttribute('aria-current');
        });
    }

    function showTab(tab, silent) {
        if (['overview', 'calendar', 'insights', 'achievements'].indexOf(tab) === -1) tab = 'overview';
        state.tab = tab;
        $all('.np-panel').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== tab; });
        renderSidebar();
        if (!silent) {
            saveState();
            var content = $('.np-content');
            if (content) {
                var y = content.getBoundingClientRect().top + window.pageYOffset - 90;
                if (window.pageYOffset > y + 40) window.scrollTo({ top: y, behavior: 'smooth' });
            }
        }
    }

    function renderAll() {
        ensureStatus();
        var stats = computeStats();
        if (stats) {
            state.bests.longestStreak = Math.max(state.bests.longestStreak || 0, stats.bestStreak);
            state.bests.bestSaved = Math.max(state.bests.bestSaved || 0, stats.saved);
            state.bests.mostSuccess = Math.max(state.bests.mostSuccess || 0, stats.successDays);
        }
        saveState();
        renderOverview(stats);
        renderCalendar(stats);
        renderInsights(stats);
        renderAchievements(stats);
        showTab(state.tab || 'overview', true);
        refreshIcons();
    }

    /* ---------------- modal helpers ---------------- */

    function openModal(modal, focusEl) {
        if (!modal) return;
        lastFocus = document.activeElement;
        modal.hidden = false;
        document.body.classList.add('np-modal-open');
        var target = focusEl || modal.querySelector('.np-modal-close');
        setTimeout(function () {
            if (target && typeof target.focus === 'function') {
                try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
            }
        }, 40);
        refreshIcons();
    }

    function closeModal(modal) {
        if (!modal || modal.hidden) return;
        modal.hidden = true;
        if (!document.querySelector('.np-modal:not([hidden])')) document.body.classList.remove('np-modal-open');
        if (lastFocus && document.contains(lastFocus) && typeof lastFocus.focus === 'function') {
            try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        }
        lastFocus = null;
    }

    function buildSetupCategories(selected) {
        var wrap = $('#np-setup-categories');
        if (!wrap) return;
        wrap.innerHTML = CATEGORIES.map(function (cat) {
            var on = selected.indexOf(cat) !== -1 ? ' checked' : '';
            return '<label class="np-check"><input type="checkbox" value="' + esc(cat) + '"' + on + '><span>' + esc(cat) + '</span></label>';
        }).join('');
    }

    function openSetup(presetKey) {
        var preset = PRESETS.filter(function (p) { return p.key === presetKey; })[0] || PRESETS[1];
        var isCustom = preset.key === 'custom';
        var days = isCustom ? 10 : preset.days;
        var targetMap = { 3: 1500, 7: 3000, 14: 5000, 30: 10000 };

        $('#np-setup-name').value = isCustom ? 'My Custom Challenge' : days + '-Day ' + preset.tag;
        $('#np-setup-days').value = days;
        var startEl = $('#np-setup-start');
        var today = todayIso();
        startEl.value = today;
        startEl.min = today;
        startEl.max = iso(addDays(new Date(), 365));
        $('#np-setup-target').value = isCustom ? '' : (targetMap[days] || 5000);
        $('#np-setup-baseline').value = '';
        $('#np-setup-custom-cats').value = '';
        $('#np-setup-rules').value = '';
        $('#np-setup-rest').checked = true;
        $('#np-setup-form').setAttribute('data-preset', preset.key);
        buildSetupCategories(preset.categories || []);
        hideError('#np-setup-error');
        openModal($('#np-setup-modal'), $('#np-setup-name'));
    }

    function syncCheckinFields() {
        var form = $('#np-checkin-form');
        if (!form) return;
        var checked = form.querySelector('input[name="outcome"]:checked');
        var val = checked ? checked.value : '';
        $('#np-saved-field').hidden = val !== 'success';
        $('#np-spent-field').hidden = val !== 'failed';
        $('#np-cat-field').hidden = val !== 'success';
    }

    function openCheckin() {
        var ch = state.challenge;
        if (!ch || ch.status !== 'active') {
            toast('No active challenge. Start one first.', 'info');
            return;
        }
        var stats = computeStats();
        if (!stats || !stats.canCheckin) {
            if (todayIso() < ch.startDate) toast('Your challenge starts on ' + prettyDate(ch.startDate) + '.', 'info');
            else toast('Today is outside your challenge dates.', 'info');
            return;
        }
        var form = $('#np-checkin-form');
        form.reset();
        hideError('#np-checkin-error');
        var row = state.days[todayIso()] || null;
        $('#np-rest-option').hidden = !ch.allowRestDays;

        var catSel = $('#np-checkin-category');
        catSel.innerHTML = '<option value="">Not specific</option>' + ch.categories.map(function (c) {
            return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
        }).join('');

        $('#np-checkin-title').textContent = row ? "Update today's check-in" : 'Daily Check-in';
        $('#np-checkin-date').textContent = prettyDate(new Date()) + ' \u00B7 Day ' + stats.elapsed + ' of ' + ch.duration;

        if (row) {
            var radio = form.querySelector('input[name="outcome"][value="' + row.status + '"]');
            if (radio) radio.checked = true;
            $('#np-checkin-saved').value = row.saved ? numText(row.saved) : '';
            $('#np-checkin-spent').value = row.spent ? numText(row.spent) : '';
            $('#np-checkin-category').value = row.category || '';
            $('#np-checkin-note').value = row.note || '';
        }
        syncCheckinFields();
        openModal($('#np-checkin-modal'), form.querySelector('input[name="outcome"]:checked') || form.querySelector('input[name="outcome"]'));
    }

    function endChallenge() {
        var ch = state.challenge;
        if (!ch || ch.status !== 'active') return;
        if (!window.confirm('End this challenge early? Your saved days and notes stay on record.')) return;
        ch.status = 'ended';
        ch.endedOn = todayIso();
        saveState();
        renderAll();
        toast('Challenge ended. Your progress is saved.', 'info');
    }

    function scrollToChoices() {
        if ((state.tab || 'overview') !== 'overview') showTab('overview');
        var section = $('#np-choices-section');
        if (!section) return;
        setTimeout(function () {
            section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            section.classList.remove('np-pulse');
            void section.offsetWidth;
            section.classList.add('np-pulse');
        }, 30);
    }

    /* ---------------- calendar ---------------- */

    function navCalendar(delta) {
        if (!state.challenge) return;
        var ch = state.challenge;
        var start = fromIso(ch.startDate);
        var end = addDays(start, ch.duration - 1);
        if (!calMonth) calMonth = monthStart(fromIso(todayIso()));
        var next = new Date(calMonth.getFullYear(), calMonth.getMonth() + delta, 1);
        var lo = monthStart(start), hi = monthStart(end);
        if (next < lo || next > hi) return;
        calMonth = next;
        renderCalendar(computeStats());
        refreshIcons();
    }

    function resetCalendarMonth() {
        var ch = state.challenge;
        if (ch) {
            var start = fromIso(ch.startDate);
            var end = addDays(start, ch.duration - 1);
            calMonth = monthStart(clampDate(new Date(), start, end));
        } else {
            calMonth = monthStart(new Date());
        }
        renderCalendar(computeStats());
        refreshIcons();
    }

    function detailRow(icon, label, value) {
        return '<div class="np-detail-item"><span><i data-lucide="' + icon + '"></i>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
    }

    function openDayDetail(key) {
        var ch = state.challenge;
        if (!ch) return;
        var modal = $('#np-day-modal');
        var row = state.days[key] || null;
        var pill = $('#np-day-pill');
        var label, tone;
        if (row) {
            if (row.status === 'success') { label = 'No-spend day'; tone = 'green'; }
            else if (row.status === 'failed') { label = 'Unnecessary purchase'; tone = 'red'; }
            else { label = 'Rest day'; tone = 'amber'; }
        } else if (key === todayIso() && ch.status === 'active') {
            label = 'Today \u00B7 not checked in'; tone = 'amber';
        } else if (key > todayIso()) {
            label = 'Upcoming day'; tone = 'grey';
        } else {
            label = 'No check-in'; tone = 'grey';
        }
        pill.className = 'np-pill np-pill-' + tone;
        pill.textContent = label;
        $('#np-day-title').textContent = prettyDate(key);

        var body = '';
        if (row) {
            body += '<div class="np-detail-grid">';
            if (row.status === 'success') body += detailRow('wallet', 'Money saved', money(row.saved || 0));
            if (row.status === 'failed') body += detailRow('circle-x', 'Unnecessary purchase', money(row.spent || 0));
            if (row.status === 'rest') body += detailRow('clock', 'Rest day', 'Streak protected');
            if (row.category) body += detailRow('tag', row.status === 'failed' ? 'Purchase category' : 'Saved in category', row.category);
            body += '</div>';
            body += '<div class="np-detail-note"><span>Daily note</span><p>' + (row.note ? esc(row.note) : '<em>No note added.</em>') + '</p></div>';
        } else if (key === todayIso() && ch.status === 'active') {
            body += '<p class="np-detail-empty"><i data-lucide="info"></i><span>No check-in yet for today. Record it before the day ends.</span></p>' +
                '<button type="button" class="btn-primary np-btn" id="np-day-checkin-btn"><i data-lucide="calendar-check"></i> Check in now</button>';
        } else if (key > todayIso()) {
            body += '<p class="np-detail-empty"><i data-lucide="calendar"></i><span>This day is still ahead. Keep your rules in mind and check in on the day.</span></p>';
        } else {
            body += '<p class="np-detail-empty"><i data-lucide="info"></i><span>No check-in was recorded for this day.</span></p>';
        }
        $('#np-day-body').innerHTML = body;
        openModal(modal);
        refreshIcons();
    }

    /* ---------------- confetti ---------------- */

    function runConfetti() {
        var canvas = $('#np-confetti');
        if (!canvas) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var ctx = canvas.getContext('2d');
        if (!ctx) return;
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = window.innerWidth * dpr;
        canvas.height = window.innerHeight * dpr;
        canvas.style.width = window.innerWidth + 'px';
        canvas.style.height = window.innerHeight + 'px';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        canvas.hidden = false;

        var colors = ['#f0b56b', '#8fcf9f', '#8fb2dd', '#f09a88', '#ece8df', '#e6d48a'];
        var parts = [];
        for (var i = 0; i < 140; i++) {
            parts.push({
                x: window.innerWidth * (0.15 + Math.random() * 0.7),
                y: -20 - Math.random() * window.innerHeight * 0.4,
                w: 5 + Math.random() * 7,
                h: 8 + Math.random() * 8,
                vx: (Math.random() - 0.5) * 2.2,
                vy: 2 + Math.random() * 3.5,
                rot: Math.random() * Math.PI,
                vr: (Math.random() - 0.5) * 0.2,
                color: colors[i % colors.length]
            });
        }
        var startTime = performance.now();
        if (confettiRaf) cancelAnimationFrame(confettiRaf);
        function frame(now) {
            var elapsed = now - startTime;
            ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
            parts.forEach(function (p) {
                p.x += p.vx;
                p.y += p.vy;
                p.rot += p.vr;
                p.vy += 0.02;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.fillStyle = p.color;
                ctx.globalAlpha = Math.max(0, 1 - elapsed / 3800);
                ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                ctx.restore();
            });
            if (elapsed < 3800) {
                confettiRaf = requestAnimationFrame(frame);
            } else {
                ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
                canvas.hidden = true;
                confettiRaf = null;
            }
        }
        confettiRaf = requestAnimationFrame(frame);
    }

    /* ---------------- event handlers ---------------- */

    function onSetupSubmit(event) {
        event.preventDefault();
        var showErr = function (msg) { showError('#np-setup-error', msg); };
        var name = $('#np-setup-name').value.trim();
        var daysRaw = $('#np-setup-days').value.trim();
        var days = Number(daysRaw);
        var start = $('#np-setup-start').value;
        var target = Number($('#np-setup-target').value);
        var baselineRaw = $('#np-setup-baseline').value.trim();
        var baseline = baselineRaw === '' ? 0 : Number(baselineRaw);
        var rules = $('#np-setup-rules').value.trim();
        var rest = $('#np-setup-rest').checked;
        var cats = $all('#np-setup-categories input:checked').map(function (i) { return i.value; });
        var customRaw = $('#np-setup-custom-cats').value;

        if (name.length < 2) return showErr('Give your challenge a name (at least 2 characters).');
        if (name.length > 60) return showErr('Challenge name must be 60 characters or fewer.');
        if (!daysRaw || !Number.isInteger(days) || days < 1 || days > 365) return showErr('Duration must be a whole number from 1 to 365 days.');
        if (!start) return showErr('Choose a start date.');
        if (start < todayIso()) return showErr('Start date must be today or later.');
        if (start > iso(addDays(new Date(), 365))) return showErr('Start date must be within the next year.');
        if (!isFinite(target) || target <= 0) return showErr('Enter a savings target greater than \u20B90.');
        if (target > MAX_AMOUNT) return showErr('Savings target is too large.');
        if (!isFinite(baseline) || baseline < 0) return showErr('Usual weekly spend must be \u20B90 or more.');
        if (baseline > MAX_AMOUNT) return showErr('Usual weekly spend is too large.');

        customRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (c) {
            if (cats.indexOf(c) === -1) cats.push(c);
        });
        var finalCats = [];
        var seen = {};
        cats.forEach(function (c) {
            var key = c.toLowerCase();
            if (!seen[key]) { seen[key] = true; finalCats.push(c); }
        });
        for (var i = 0; i < finalCats.length; i++) {
            if (finalCats[i].length > 40) return showErr('Category names must be 40 characters or fewer.');
        }
        if (finalCats.length === 0) return showErr('Select at least one restricted category.');
        if (finalCats.length > 15) return showErr('Use up to 15 restricted categories.');
        if (rules.length > 1000) return showErr('Rules must be 1000 characters or fewer.');

        if (state.challenge && state.challenge.status === 'active') {
            if (!window.confirm('You already have an active challenge. Start a new one and replace it?')) return;
        }

        hideError('#np-setup-error');
        var btn = $('#np-setup-submit');
        var original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="np-spinner" aria-hidden="true"></span> Starting\u2026';

        setTimeout(function () {
            state.challenge = {
                id: 'ch-' + Date.now(),
                name: name,
                duration: days,
                startDate: start,
                target: target,
                baselineWeekly: baseline,
                categories: finalCats,
                rules: rules,
                allowRestDays: rest,
                status: 'active',
                endedOn: null,
                completedOn: null,
                counted: false
            };
            state.days = {};
            state.tab = 'overview';
            calMonth = null;
            btn.disabled = false;
            btn.innerHTML = original;
            closeModal($('#np-setup-modal'));
            renderAll();
            showTab('overview', true);
            var msg = start === todayIso()
                ? 'Challenge started! Your first daily check-in is ready.'
                : 'Challenge started! It begins on ' + prettyDate(start) + '.';
            toast(msg, 'success');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 520);
    }

    function onCheckinSubmit(event) {
        event.preventDefault();
        var ch = state.challenge;
        if (!ch || ch.status !== 'active') return;
        var stats = computeStats();
        if (!stats || !stats.canCheckin) {
            closeModal($('#np-checkin-modal'));
            toast('Today is not an active challenge day.', 'error');
            return;
        }
        var form = $('#np-checkin-form');
        var checked = form.querySelector('input[name="outcome"]:checked');
        if (!checked) return showError('#np-checkin-error', 'Choose Yes or No to continue.');
        var outcome = checked.value;
        if (outcome === 'rest' && !ch.allowRestDays) return showError('#np-checkin-error', 'Rest days are not allowed in this challenge.');

        var saved = 0, spent = 0, category = '';
        var savedRaw = $('#np-checkin-saved').value.trim();
        var spentRaw = $('#np-checkin-spent').value.trim();
        if (outcome === 'success') {
            saved = savedRaw === '' ? 0 : Number(savedRaw);
            if (!isFinite(saved) || saved < 0) return showError('#np-checkin-error', 'Amount saved must be \u20B90 or more.');
            if (saved > MAX_AMOUNT) return showError('#np-checkin-error', 'Amount saved is too large.');
            category = $('#np-checkin-category').value || '';
        } else if (outcome === 'failed') {
            spent = spentRaw === '' ? 0 : Number(spentRaw);
            if (!isFinite(spent) || spent < 0) return showError('#np-checkin-error', 'Amount spent must be \u20B90 or more.');
            if (spent > MAX_AMOUNT) return showError('#np-checkin-error', 'Amount spent is too large.');
        }
        var note = $('#np-checkin-note').value.trim();
        if (note.length > 500) return showError('#np-checkin-error', 'Notes must be 500 characters or fewer.');
        hideError('#np-checkin-error');

        var todayKey = todayIso();
        state.days[todayKey] = { status: outcome, saved: saved, spent: spent, category: category, note: note, checkedAt: Date.now() };
        var endKey = iso(addDays(fromIso(ch.startDate), ch.duration - 1));
        var justCompleted = false;
        if (todayKey === endKey) {
            ch.status = 'completed';
            ch.completedOn = todayKey;
            justCompleted = true;
        }
        saveState();
        renderAll();

        var overlay = $('#np-anim');
        overlay.className = 'np-anim ' + (outcome === 'success' ? 'is-success' : (outcome === 'failed' ? 'is-fail' : 'is-rest'));
        overlay.hidden = false;
        var animIcon = outcome === 'success' ? 'circle-check' : (outcome === 'failed' ? 'circle-x' : 'clock');
        $('#np-anim-icon').innerHTML = '<i data-lucide="' + animIcon + '"></i>';
        $('#np-anim-title').textContent = outcome === 'success' ? 'Nice work!' : (outcome === 'failed' ? 'Check-in saved' : 'Rest day saved');
        $('#np-anim-text').textContent = outcome === 'success'
            ? (saved > 0 ? money(saved) + ' avoided today. Keep it going!' : 'You stayed on track today.')
            : (outcome === 'failed' ? 'One slip is okay. Tomorrow is a new chance.' : 'Rest days keep the plan realistic.');
        refreshIcons();

        setTimeout(function () {
            overlay.hidden = true;
            closeModal($('#np-checkin-modal'));
            var newStats = computeStats();
            if (justCompleted && newStats) {
                runConfetti();
                toast('Challenge complete! You finished ' + ch.duration + (ch.duration === 1 ? ' day' : ' days') + ' and saved ' + money(newStats.saved) + '.', 'success');
            } else if (outcome === 'success') {
                toast('Check-in saved. ' + (saved > 0 ? money(saved) + ' added to your savings.' : 'Another no-spend day in the books.'), 'success');
            } else if (outcome === 'failed') {
                toast('Check-in saved. Tomorrow is a new chance.', 'info');
            } else {
                toast('Rest day recorded.', 'info');
            }
        }, 1250);
    }

    function bindEvents() {
        document.addEventListener('click', function (event) {
            var t = event.target;
            if (!(t instanceof Element)) return;

            var presetBtn = t.closest('[data-start-preset]');
            if (presetBtn) { openSetup(presetBtn.getAttribute('data-start-preset')); return; }

            if (t.closest('#np-start-new') || t.closest('#np-start-new-2')) { scrollToChoices(); return; }
            if (t.closest('[data-go-choices]')) { scrollToChoices(); return; }

            if (t.closest('#np-open-checkin')) { openCheckin(); return; }
            if (t.closest('#np-end-challenge')) { endChallenge(); return; }
            if (t.closest('#np-day-checkin-btn')) {
                closeModal($('#np-day-modal'));
                setTimeout(openCheckin, 150);
                return;
            }

            var closeBtn = t.closest('[data-close-modal]');
            if (closeBtn) {
                var modalToClose = closeBtn.closest('.np-modal');
                if (modalToClose) closeModal(modalToClose);
                return;
            }

            var tabBtn = t.closest('[data-tab]');
            if (tabBtn) { showTab(tabBtn.getAttribute('data-tab')); return; }

            var calNav = t.closest('[data-cal-nav]');
            if (calNav) { navCalendar(Number(calNav.getAttribute('data-cal-nav'))); return; }
            if (t.closest('[data-cal-today]')) { resetCalendarMonth(); return; }

            var calDay = t.closest('[data-cal-date]');
            if (calDay) { openDayDetail(calDay.getAttribute('data-cal-date')); return; }

            var backdrop = t.closest('.np-modal');
            if (backdrop && t === backdrop) closeModal(backdrop);
        });

        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            var open = $all('.np-modal').filter(function (m) { return !m.hidden; });
            if (open.length) closeModal(open[open.length - 1]);
        });

        $('#np-setup-form').addEventListener('submit', onSetupSubmit);
        $('#np-checkin-form').addEventListener('submit', onCheckinSubmit);
        $('#np-checkin-form').addEventListener('change', function (event) {
            if (event.target && event.target.name === 'outcome') syncCheckinFields();
        });
    }

    function init() {
        state = loadState();
        ensureStatus();

        bindEvents();
        refreshIcons();

        setTimeout(function () {
            var loading = $('#np-loading');
            var main = $('#np-main');
            if (loading) loading.hidden = true;
            if (main) main.hidden = false;
            renderAll();
        }, 480);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
