// --- APP CONSTANTS & STATE ---
let ACTIVE_TAX_YEAR = "2026";

let limitsData = {};
let expenseData = { needs: [], wants: [], debts: [], yearly: [] };
let accountsData = [];
let creditCardsData = [];
let physicalAssetsData = [];
let purchasesData = [];
let savingsGoalsData = [];
let iraLumpSumsData = [];
let monthlyDeductionsData = [];
let syncTimeout = null;
let isInitializing = true;
let safeToSync = false;
let uploadPollingInterval = null;
let globalSyncMonitor = null;
let isShowingCompletion = false;
let authNeedsSetup = false;
let isBackgroundProcessActive = false;
let isUiGloballyLocked = false;
let isProgressMinimized = window.innerWidth < 640;

// Session Modal Trackers
let sessionsPollingInterval = null;
let currentSessionsJson = "";

// --- SEARCH STATES & BACKGROUND TIMEOUTS ---
let expenseSearchQuery = "";
let purchaseSearchQuery = "";
let accountSearchQuery = "";
let ccSearchQuery = "";
let assetSearchQuery = "";

let searchTimeouts = {
    expense: null,
    purchase: null,
    account: null,
    cc: null,
    asset: null
};

// --- CHART STATE VARIABLES ---
//let currentRetirementView = 'balances'; // 'balances', 'contributions', or 'table'
//let retirementChartInstance = null;
//let retirementChartType = 'balances';
//let lastRetirementTimeline = [];
let retirementChartInstance = null;
let retirementCategory = 'balances'; // 'balances' or 'contributions'
let retirementFormat = 'chart';     // 'chart' or 'table'
let lastRetirementTimeline = [];
let netWorthHistoryData = [];
let netWorthChartInstance = null;
let currentChartType = 'line';

// --- CONFIRMATION MODAL STATE ---
let confirmActionCallback = null;

// --- THEME & UI PREFERENCES ---
let currentThemeMode = "dark";
let currentAccentColor = "indigo";
let is2FAEnabled = false;

function hexToRgb(hex) {
    let cleanHex = (hex || '#6366f1').replace('#', '');
    if (cleanHex.length === 3) {
        cleanHex = cleanHex.split('').map(c => c + c).join('');
    }
    const num = parseInt(cleanHex, 16);
    return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
    };
}

const getTodayStr = () => {
    const tzOffset = (new Date()).getTimezoneOffset() * 60000;
    return (new Date(Date.now() - tzOffset)).toISOString().split('T')[0];
};