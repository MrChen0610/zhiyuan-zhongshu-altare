// 心理的“身体”：只管感受怎么起、怎么退、怎么相互影响，不规定它该有什么感受、该在乎什么、该是什么性格。
// 有什么感受、为什么，由它自己判断；在乎什么、是什么样的人，从它自己的经历里长出来。
'use strict';

// 【在乎的事】它为什么事动了情，用它自己的话记下来。同样的事常让它动情，就越来越在乎；
// 很久没碰到，就慢慢淡了。越在乎，这类事带来的感受越强（乘 0.5 + 在乎）。没有预先写好的在乎清单
const CARE = { start: 0.5, rate: 0.3, halfDays: 30, floor: 0.05, sameAt: 0.35, max: 40, shown: 6 };

// 【习惯化与敏感化】同一类事接连发生，两个过程同时在走：每次都习惯一点（越来越淡）；
// 够强烈的（不分好受难受）同时还在敏感化。谁占上风看强度，不看好坏。次数按真实时间淡忘
const HABIT = { halfDays: 3, fade: 0.35, sensitize: 0.15, maxSense: 4, strongAt: 0.6 };

// 【身体】唤醒度：感受有多激动，加上有没有精神。累了的时候难受的感受来得更猛
const AROUSAL = { 喜: 0.6, 怒: 0.9, 忧: 0.5, 思: 0.4, 悲: 0.2, 恐: 0.9, 惊: 1, 羞愧: 0.6, 内疚: 0.4, 自豪: 0.6, 感激: 0.3, 孤单: 0.2, 无聊: 0.1 };
const BODY = { irritable: 0.5, rest: 0.3, feel: 0.7, tiredDrag: 0.3, fullUntil: 0.5, emptyAt: 1.5 };

// 【心境的底色】心境回到的地方不是 0，而是它这段日子过得怎么样：长期心境慢慢挪着底色（享乐适应）
const SETPOINT = { drift: 0.5, driftDays: 60, max: 0.5 };

// 【感染】它觉得用户此刻是什么情绪，那份情绪会传过来一点，越熟传得越多
const CONTAGION = { rate: 0.25 };

// 【关切】和“我自己”有关的事，在乎得更快一点（洛克说的 concern）。只是倾向
const CONCERN = { self: 0.5 };

// 【重新评价】不是睡一觉就自动变轻：是在比当时平静的时候想起那件事（打开了改写窗口），
// 睡觉时才换个角度想、把改写过的样子定下来。想通了那段记忆的情绪轻一截。越练越会
const REAPPRAISE = { perSleep: 3, minEmotion: 0.3, ease: 0.35, practice: 0.05, againDays: 3 };

// 【压着】它自己决定不流露的难受，大部分压进心里（见 emotion.js 的 PENT）
const HOLD = 0.7;

// 【习惯】做法里它最常用的几种，就是它的习惯；不评好坏
const HABITS = { shown: 4, minTimes: 3 };

module.exports = { CARE, HABIT, AROUSAL, BODY, SETPOINT, CONTAGION, CONCERN, REAPPRAISE, HOLD, HABITS };
