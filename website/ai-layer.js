// ═══════════════════════════════════════════════════════════════
// QUASAR Local AI Layer — in-browser analytics, no API keys.
// Reads live TON testnet metrics from the public Toncenter JSON-RPC
// (read-only getters), keeps a rolling history in localStorage and
// computes trends, z-score anomalies and linear-regression forecasts
// locally. No LLM, no tokens, no backend, no Telegram initData.
// ═══════════════════════════════════════════════════════════════
(function attachQuasarAiLayer(root) {
    'use strict';

    var RPC_URL = 'https://testnet.toncenter.com/api/v2/jsonRPC';
    var POLL_INTERVAL_MS = 60000;
    var RPC_GAP_MS = 1150; // public endpoint rate limit: ~1 rps without a key
    var REQUEST_TIMEOUT_MS = 12000;
    var MAX_HISTORY_POINTS = 60;
    var ANOMALY_Z_THRESHOLD = 2.5;
    var FLAT_DELTA_PCT = 0.2;
    var HISTORY_STORAGE_KEY = 'quasar:web-ai-layer:history:v1';
    var DECIMALS = 9;

    var METRICS = [
        { key: 'lpSupply', label: 'LP supply', unit: 'LP' },
        { key: 'tonReserve', label: 'TON pool reserve', unit: 'TON' },
        { key: 'qsrReserve', label: 'QSR pool reserve', unit: 'QSR' },
        { key: 'farmStaked', label: 'Farm staked', unit: 'QSR' },
    ];

    var CONTRACTS = [
        { name: 'QuasarMasterCore', address: 'kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei' },
        { name: 'QuasarWallet', address: 'kQDKfcPIaOutJMWjFDKoAJTErImrqk6ThiPAvvzRnUhCeCFe' },
        { name: 'QuasarDeFi', address: 'kQBnQGMJDtODvaY1FLDIFkzIBhfs34aEH33KmvRrebFhtUsY' },
        {
            name: 'QuasarAdminTimelock',
            address: 'kQAXQgR7zYxsyKEtIxVJrb8n9XE6zlv7e78s5cbfu4VTbSae',
        },
    ];

    var DEFI_ADDRESS = CONTRACTS[2].address;
    var history = {};
    var pollTimer = null;
    var inFlight = false;

    // ── Pure analytics engine (no DOM, no network) ─────────────────

    function pushSample(samples, value, t) {
        var next = samples.concat([{ t: t || Date.now(), value: value }]);
        return next.length > MAX_HISTORY_POINTS
            ? next.slice(next.length - MAX_HISTORY_POINTS)
            : next;
    }

    function linearSlope(values) {
        var n = values.length;
        if (n < 2) return 0;
        var tMean = (n - 1) / 2;
        var vMean = 0;
        var i;
        for (i = 0; i < n; i += 1) vMean += values[i];
        vMean /= n;
        var num = 0;
        var den = 0;
        for (i = 0; i < n; i += 1) {
            num += (i - tMean) * (values[i] - vMean);
            den += (i - tMean) * (i - tMean);
        }
        return den === 0 ? 0 : num / den;
    }

    function analyzeMetric(key, label, unit, samples) {
        if (!samples || samples.length === 0) return null;
        var values = samples.map(function (sample) {
            return sample.value;
        });
        var latest = values[values.length - 1];
        var mean =
            values.reduce(function (sum, value) {
                return sum + value;
            }, 0) / values.length;
        var variance =
            values.reduce(function (sum, value) {
                return sum + (value - mean) * (value - mean);
            }, 0) / values.length;
        var std = Math.sqrt(variance);
        var volatilityPct = mean > 0 ? (std / mean) * 100 : 0;

        var previous = values.length >= 2 ? values[values.length - 2] : null;
        var deltaPct =
            previous !== null && previous !== 0
                ? ((latest - previous) / Math.abs(previous)) * 100
                : null;
        var trend =
            deltaPct === null || Math.abs(deltaPct) < FLAT_DELTA_PCT
                ? 'flat'
                : deltaPct > 0
                  ? 'up'
                  : 'down';
        var zScore = std > 0 ? (latest - mean) / std : null;
        var anomaly = zScore !== null && Math.abs(zScore) >= ANOMALY_Z_THRESHOLD;
        var slope = linearSlope(values);
        var forecast = values.length >= 3 ? latest + slope : null;

        return {
            key: key,
            label: label,
            unit: unit,
            latest: latest,
            deltaPct: deltaPct,
            trend: trend,
            volatilityPct: volatilityPct,
            zScore: zScore,
            anomaly: anomaly,
            forecast: forecast,
            samples: values.length,
        };
    }

    function formatNumber(value) {
        return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
    }

    function trendWord(trend) {
        if (trend === 'up') return 'rising';
        if (trend === 'down') return 'declining';
        return 'stable';
    }

    function buildSummary(analyses, health, snapshotStale) {
        var parts = [];
        if (analyses.length === 0) {
            return 'Local AI layer is collecting metric history: full analysis appears after 2-3 refresh cycles (60 s per cycle).';
        }
        analyses.forEach(function (analysis) {
            var delta =
                analysis.deltaPct === null
                    ? ''
                    : ', ' +
                      (analysis.deltaPct >= 0 ? '+' : '') +
                      formatNumber(analysis.deltaPct) +
                      '% per interval';
            parts.push(
                analysis.label +
                    ': ' +
                    formatNumber(analysis.latest) +
                    ' ' +
                    analysis.unit +
                    ' — ' +
                    trendWord(analysis.trend) +
                    delta +
                    '.',
            );
        });
        var withForecast = analyses.filter(function (analysis) {
            return analysis.forecast !== null;
        });
        if (withForecast.length > 0) {
            parts.push(
                'Next-interval forecast (linear regression): ' +
                    withForecast
                        .map(function (analysis) {
                            return (
                                analysis.label +
                                ' \u2248 ' +
                                formatNumber(analysis.forecast) +
                                ' ' +
                                analysis.unit
                            );
                        })
                        .join('; ') +
                    '.',
            );
        }
        var anomalies = analyses.filter(function (analysis) {
            return analysis.anomaly;
        });
        if (anomalies.length > 0) {
            parts.push(
                '\u26A0\uFE0F Anomalies (|z-score| \u2265 ' +
                    ANOMALY_Z_THRESHOLD +
                    '): ' +
                    anomalies
                        .map(function (analysis) {
                            return analysis.label + ' (z=' + analysis.zScore.toFixed(2) + ')';
                        })
                        .join(', ') +
                    '.',
            );
        } else {
            parts.push('No anomalies: every metric is within \u00B12.5\u03C3 of its history.');
        }
        if (health) {
            parts.push(
                'On-chain health: ' +
                    health.okCount +
                    '/' +
                    health.total +
                    ' contracts read without errors' +
                    (health.errors.length > 0 ? '; unread: ' + health.errors.join(', ') : '') +
                    '.',
            );
        }
        if (snapshotStale) parts.push('Snapshot is cached — Toncenter is temporarily unavailable.');
        return parts.join(' ');
    }

    // ── Live testnet reads (public RPC, read-only, no key) ──────────

    function rpcCall(method, address) {
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timeout = controller
            ? setTimeout(function () {
                  controller.abort();
              }, REQUEST_TIMEOUT_MS)
            : null;
        return fetch(RPC_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: 'quasar-web-' + method,
                jsonrpc: '2.0',
                method: 'runGetMethod',
                params: { address: address, method: method, stack: [] },
            }),
            signal: controller ? controller.signal : undefined,
        })
            .then(function (response) {
                return response.json().catch(function () {
                    throw new Error('Toncenter returned a non-JSON response');
                });
            })
            .then(function (payload) {
                var stack = payload && payload.result && payload.result.stack;
                if (!Array.isArray(stack)) throw new Error('Toncenter returned no result stack');
                return stack;
            })
            .finally(function () {
                if (timeout) clearTimeout(timeout);
            });
    }

    function readStackInt(item) {
        var value = Array.isArray(item) ? item[1] : item && item.value;
        if (typeof value !== 'string' && typeof value !== 'number') {
            throw new Error('Unexpected getter response');
        }
        return BigInt(value);
    }

    function toCoins(raw) {
        var whole = raw / 10n ** BigInt(DECIMALS);
        var fraction = (raw % 10n ** BigInt(DECIMALS))
            .toString()
            .padStart(DECIMALS, '0')
            .slice(0, 4)
            .replace(/0+$/, '');
        return fraction
            ? whole.toLocaleString('en-US') + '.' + fraction
            : whole.toLocaleString('en-US');
    }

    var delay = function (ms) {
        return new Promise(function (resolve) {
            setTimeout(resolve, ms);
        });
    };

    function loadGetterSnapshot() {
        var poolStack = null;
        var farmStack = null;
        return rpcCall('poolInfo', DEFI_ADDRESS)
            .then(function (stack) {
                poolStack = stack;
                return delay(RPC_GAP_MS);
            })
            .then(function () {
                return rpcCall('farmInfo', DEFI_ADDRESS);
            })
            .then(function (stack) {
                farmStack = stack;
                return {
                    lpSupply: readStackInt(poolStack[0]),
                    tonReserve: readStackInt(poolStack[1]),
                    qsrReserve: readStackInt(poolStack[2]),
                    farmStaked: readStackInt(farmStack[0]),
                    fetchedAt: Date.now(),
                };
            });
    }

    function loadHealth() {
        var okCount = 0;
        var errors = [];
        var index = 0;
        function next() {
            if (index >= CONTRACTS.length) {
                return Promise.resolve({
                    okCount: okCount,
                    total: CONTRACTS.length,
                    errors: errors,
                });
            }
            var contract = CONTRACTS[index];
            index += 1;
            return rpcCall('getAddressBalance', contract.address)
                .then(function () {
                    okCount += 1;
                })
                .catch(function (reason) {
                    errors.push(
                        contract.name +
                            ' (' +
                            (reason instanceof Error ? reason.message : 'read failed') +
                            ')',
                    );
                })
                .then(function () {
                    return delay(RPC_GAP_MS);
                })
                .then(next);
        }
        return next();
    }

    // ── History persistence ─────────────────────────────────────────

    function loadHistory() {
        try {
            var parsed = JSON.parse(root.localStorage.getItem(HISTORY_STORAGE_KEY) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (error) {
            return {};
        }
    }

    function saveHistory() {
        try {
            root.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
        } catch (error) {
            // localStorage may be unavailable (private mode); live reads still work.
        }
    }

    // ── Rendering ───────────────────────────────────────────────────

    function formatTime(ms) {
        return new Date(ms).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    }

    var TREND_BADGE = { up: '\u25B2 rising', down: '\u25BC falling', flat: '\u25CF flat' };

    function render(analyses, health, generatedAt, stale) {
        var grid = document.getElementById('ai-metric-grid');
        var summary = document.getElementById('ai-summary');
        var healthLine = document.getElementById('ai-health');
        var updated = document.getElementById('ai-updated');
        if (!grid || !summary) return;

        grid.innerHTML = '';
        analyses.forEach(function (analysis) {
            var card = document.createElement('article');
            card.className = 'ai-metric-card' + (analysis.anomaly ? ' anomaly' : '');
            var deltaText =
                analysis.deltaPct === null
                    ? ''
                    : '\u0394 ' +
                      (analysis.deltaPct >= 0 ? '+' : '') +
                      analysis.deltaPct.toFixed(2) +
                      '% \u00B7 ';
            var details =
                deltaText +
                'volatility ' +
                analysis.volatilityPct.toFixed(2) +
                '%' +
                (analysis.zScore !== null ? ' \u00B7 z=' + analysis.zScore.toFixed(2) : '');
            var forecastLine =
                analysis.forecast === null
                    ? ''
                    : '<p class="ai-metric-forecast">Forecast: ' +
                      formatNumber(analysis.forecast) +
                      ' ' +
                      analysis.unit +
                      '</p>';
            card.innerHTML =
                '<header><strong>' +
                analysis.label +
                '</strong><span class="ai-trend-badge ai-trend-' +
                analysis.trend +
                '">' +
                (TREND_BADGE[analysis.trend] || analysis.trend) +
                '</span></header>' +
                '<p class="ai-metric-value">' +
                formatNumber(analysis.latest) +
                ' ' +
                analysis.unit +
                '</p>' +
                '<p class="ai-metric-details">' +
                details +
                '</p>' +
                forecastLine +
                '<p class="ai-metric-samples">' +
                analysis.samples +
                ' samples in history</p>';
            grid.appendChild(card);
        });

        summary.textContent = buildSummary(analyses, health, stale);
        if (health)
            healthLine.textContent = 'On-chain health: ' + health.okCount + '/' + health.total;
        updated.textContent = 'Summary: ' + formatTime(generatedAt);
    }

    function setStatus(message) {
        var summary = document.getElementById('ai-summary');
        if (summary) summary.textContent = message;
    }

    // ── Poll loop ───────────────────────────────────────────────────

    function poll() {
        if (inFlight) return;
        inFlight = true;
        var snapshot = null;
        var health = null;
        return loadGetterSnapshot()
            .then(function (value) {
                snapshot = value;
                return loadHealth();
            })
            .catch(function () {
                // Snapshot failed: still try the health pass so the panel degrades gracefully.
                return loadHealth();
            })
            .then(function (healthValue) {
                health = healthValue;
                if (snapshot) {
                    METRICS.forEach(function (metric) {
                        history[metric.key] = pushSample(
                            history[metric.key] || [],
                            Number(snapshot[metric.key]) / 1e9,
                            snapshot.fetchedAt,
                        );
                    });
                    saveHistory();
                }
                var analyses = [];
                METRICS.forEach(function (metric) {
                    var analysis = analyzeMetric(
                        metric.key,
                        metric.label,
                        metric.unit,
                        history[metric.key] || [],
                    );
                    if (analysis) analyses.push(analysis);
                });
                render(analyses, health, Date.now(), snapshot === null);
            })
            .catch(function (reason) {
                setStatus(
                    'Local AI layer could not read testnet: ' +
                        (reason instanceof Error ? reason.message : 'unknown error') +
                        '. Retrying in 60 s.',
                );
            })
            .finally(function () {
                inFlight = false;
            });
    }

    function init() {
        history = loadHistory();
        if (document.getElementById('ai-metric-grid')) {
            void poll();
            pollTimer = root.setInterval(function () {
                if (document.visibilityState !== 'hidden') void poll();
            }, POLL_INTERVAL_MS);
        }
    }

    var quasarAiLayer = {
        init: init,
        poll: poll,
        pushSample: pushSample,
        analyzeMetric: analyzeMetric,
        buildSummary: buildSummary,
        getHistory: function () {
            return history;
        },
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = quasarAiLayer; // Node-based unit tests
    } else {
        root.QuasarAiLayer = quasarAiLayer;
    }
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof document !== 'undefined' && document.readyState !== 'loading') {
    window.QuasarAiLayer.init();
} else if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
        window.QuasarAiLayer.init();
    });
}
