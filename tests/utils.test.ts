import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  withRetry,
  withTimeout,
  ReviewError,
  ErrorCodes,
  isReviewError,
  formatError,
  RateLimiter,
  withRateLimit,
  ReportGenerator
} from '../src/utils/index.js';
import { validReport } from './fixtures.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Error handler', () => {
  describe('withRetry', () => {
    it('returns the result on the first successful attempt', async () => {
      const fn = vi.fn().mockResolvedValue('ok');
      await expect(withRetry(fn, 3, 1)).resolves.toBe('ok');
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('retries transient failures and eventually succeeds', async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new Error('transient 1'))
        .mockRejectedValueOnce(new Error('transient 2'))
        .mockResolvedValue('ok');
      await expect(withRetry(fn, 3, 1)).resolves.toBe('ok');
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('throws ReviewError with RETRY_EXHAUSTED after all retries fail', async () => {
      const fn = vi.fn().mockRejectedValue(new Error('boom'));
      const error = await withRetry(fn, 3, 1).catch(e => e);
      expect(isReviewError(error)).toBe(true);
      expect(error.code).toBe(ErrorCodes.RETRY_EXHAUSTED);
      expect(error.message).toContain('boom');
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('uses exponential backoff with jitter between attempts', async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = 50ms
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
      const fn = vi.fn().mockRejectedValue(new Error('fail'));

      const promise = withRetry(fn, 4, 1000).catch(e => e);
      await vi.runAllTimersAsync();
      const error = await promise;

      expect(error.code).toBe(ErrorCodes.RETRY_EXHAUSTED);
      const delays = setTimeoutSpy.mock.calls.map(call => call[1]);
      // delayMs * 2^(attempt-1) + jitter
      expect(delays).toEqual([1050, 2050, 4050]);
    });
  });

  describe('withTimeout', () => {
    it('resolves when the function completes before the timeout', async () => {
      await expect(withTimeout(async () => 'done', 1000)).resolves.toBe('done');
    });

    it('rejects with AGENT_TIMEOUT when the timeout is reached', async () => {
      vi.useFakeTimers();
      const never = () => new Promise<string>(() => {});
      const promise = withTimeout(never, 500, 'too slow').catch(e => e);
      await vi.advanceTimersByTimeAsync(500);
      const error = await promise;
      expect(error).toBeInstanceOf(ReviewError);
      expect(error.code).toBe(ErrorCodes.AGENT_TIMEOUT);
      expect(error.message).toBe('too slow');
      expect(error.metadata).toEqual({ timeoutMs: 500 });
    });

    it('propagates errors thrown by the function', async () => {
      await expect(withTimeout(async () => { throw new Error('inner'); }, 1000)).rejects.toThrow('inner');
    });
  });

  describe('formatError / isReviewError', () => {
    it('formats ReviewError, Error, and unknown values', () => {
      expect(formatError(new ReviewError('bad', ErrorCodes.PR_NOT_FOUND))).toBe('[PR_NOT_FOUND] bad');
      expect(formatError(new Error('plain'))).toBe('plain');
      expect(formatError('text')).toBe('text');
      expect(isReviewError(new Error('x'))).toBe(false);
    });
  });
});

describe('RateLimiter', () => {
  it('allows requests within the limits', () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 2, maxTokensPerMinute: 1000, maxConcurrent: 2 });
    expect(limiter.canProceed(500)).toBe(true);
  });

  it('tracks requests and tokens in the window after acquire()', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 5, maxTokensPerMinute: 1000, maxConcurrent: 5 });
    await limiter.acquire(300);
    await limiter.acquire(200);
    const status = limiter.getStatus();
    expect(status.activeRequests).toBe(2);
    expect(status.requestsInWindow).toBe(2);
    expect(status.tokensInWindow).toBe(500);
    expect(status.availableTokens).toBe(500);
  });

  it('blocks when requests per minute are exhausted', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 1, maxTokensPerMinute: 10_000, maxConcurrent: 5 });
    await limiter.acquire(100);
    limiter.release();
    expect(limiter.canProceed(100)).toBe(false);
  });

  it('blocks when the token budget would be exceeded', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10, maxTokensPerMinute: 1000, maxConcurrent: 5 });
    await limiter.acquire(800);
    limiter.release();
    expect(limiter.canProceed(300)).toBe(false);
    expect(limiter.canProceed(200)).toBe(true);
  });

  it('blocks when max concurrent requests are active', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10, maxTokensPerMinute: 10_000, maxConcurrent: 1 });
    await limiter.acquire(100);
    expect(limiter.canProceed(100)).toBe(false);
    limiter.release();
    expect(limiter.canProceed(100)).toBe(true);
  });

  it('prunes records older than 60 seconds (sliding window)', async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequestsPerMinute: 1, maxTokensPerMinute: 10_000, maxConcurrent: 5 });
    await limiter.acquire(100);
    limiter.release();
    expect(limiter.canProceed(100)).toBe(false);

    vi.advanceTimersByTime(60_001);
    expect(limiter.canProceed(100)).toBe(true);
    expect(limiter.getStatus().requestsInWindow).toBe(0);
  });

  it('waits for the rate limit window before acquiring', async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequestsPerMinute: 1, maxTokensPerMinute: 10_000, maxConcurrent: 5 });
    await limiter.acquire(100);
    limiter.release();

    let acquired = false;
    const pending = limiter.acquire(100).then(() => { acquired = true; });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(acquired).toBe(false);

    await vi.advanceTimersByTimeAsync(31_000);
    await pending;
    expect(acquired).toBe(true);
  });

  it('queues callers until a concurrent slot is released (waitForSlot)', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10, maxTokensPerMinute: 10_000, maxConcurrent: 1 });
    await limiter.acquire(100);

    let secondAcquired = false;
    const second = limiter.acquire(100).then(() => { secondAcquired = true; });

    await Promise.resolve();
    expect(secondAcquired).toBe(false);

    limiter.release();
    await second;
    expect(secondAcquired).toBe(true);
    expect(limiter.getStatus().activeRequests).toBe(1);
  });

  it('release() updates the last record with actual token usage', async () => {
    const limiter = new RateLimiter();
    await limiter.acquire(1000);
    limiter.release(250);
    expect(limiter.getStatus().tokensInWindow).toBe(250);
  });

  it('withRateLimit acquires and releases around the wrapped function', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10, maxTokensPerMinute: 10_000, maxConcurrent: 1 });
    await expect(withRateLimit(limiter, async () => 'value', 100)).resolves.toBe('value');
    expect(limiter.getStatus().activeRequests).toBe(0);

    await expect(withRateLimit(limiter, async () => { throw new Error('x'); }, 100)).rejects.toThrow('x');
    expect(limiter.getStatus().activeRequests).toBe(0);
  });
});

describe('ReportGenerator', () => {
  const generator = new ReportGenerator();

  it('generates valid JSON that round-trips', () => {
    const json = generator.generateJSONReport(validReport);
    expect(JSON.parse(json)).toEqual(validReport);
  });

  it('generates Markdown with summary and file details', () => {
    const md = generator.generateMarkdownReport(validReport);
    expect(md).toContain('# 🔍 Code Review Report');
    expect(md).toContain('src/premium.ts');
    expect(md).not.toContain('undefined');
  });

  it('generates an HTML document', () => {
    const html = generator.generateHTMLReport(validReport);
    expect(html).toMatch(/<html/i);
    expect(html).toContain('src/premium.ts');
  });
});
