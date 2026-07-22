import { describe, it, expect } from 'bun:test';
import {
  getPiModelsForAuthProvider,
  isDeprecatedClaudeOpus46Model,
} from '../models-pi.ts';

describe('Curated OpenAI / Codex model catalog', () => {
  describe('getPiModelsForAuthProvider', () => {
    it('returns curated catalog for openai provider', () => {
      const models = getPiModelsForAuthProvider('openai');
      expect(models.length).toBeGreaterThan(0);
      // All curated models should have pi/ prefix
      for (const m of models) {
        expect(m.id.startsWith('pi/')).toBe(true);
        expect(m.provider).toBe('pi');
      }
    });

    it('returns curated catalog for openai-codex provider', () => {
      const models = getPiModelsForAuthProvider('openai-codex');
      expect(models.length).toBeGreaterThan(0);
      // Should be the same curated set
      const openaiModels = getPiModelsForAuthProvider('openai');
      expect(models.map(m => m.id)).toEqual(openaiModels.map(m => m.id));
    });

    it('curated catalog does not include deprecated gpt-4 family', () => {
      const models = getPiModelsForAuthProvider('openai');
      const ids = models.map(m => m.id);
      for (const id of ids) {
        const bare = id.replace(/^pi\//, '');
        expect(bare.startsWith('gpt-4')).toBe(false);
      }
    });

    it('curated catalog does not include deprecated o3/o4-mini', () => {
      const models = getPiModelsForAuthProvider('openai');
      const ids = models.map(m => m.id.replace(/^pi\//, ''));
      expect(ids).not.toContain('o3');
      expect(ids).not.toContain('o4-mini');
    });

    it('curated catalog does not include codex-mini-latest', () => {
      const models = getPiModelsForAuthProvider('openai-codex');
      const ids = models.map(m => m.id.replace(/^pi\//, ''));
      expect(ids).not.toContain('codex-mini-latest');
    });

    it('curated catalog includes 5.6 family models', () => {
      const models = getPiModelsForAuthProvider('openai');
      const ids = models.map(m => m.id.replace(/^pi\//, ''));
      expect(ids).toContain('gpt-5.6-luna');
      expect(ids).toContain('gpt-5.6-terra');
      expect(ids).toContain('gpt-5.6-sol');
    });

    it('curated catalog includes 5.4 nano and mini', () => {
      const models = getPiModelsForAuthProvider('openai');
      const ids = models.map(m => m.id.replace(/^pi\//, ''));
      expect(ids).toContain('gpt-5.4-nano');
      expect(ids).toContain('gpt-5.4-mini');
    });

    it('curated models have contextWindow of 400K', () => {
      const models = getPiModelsForAuthProvider('openai');
      for (const m of models) {
        expect(m.contextWindow).toBe(400_000);
      }
    });
  });

  describe('isDeprecatedClaudeOpus46Model', () => {
    it('detects pi/-prefixed variant', () => {
      expect(isDeprecatedClaudeOpus46Model('pi/claude-opus-4-6')).toBe(true);
    });

    it('detects bare variant', () => {
      expect(isDeprecatedClaudeOpus46Model('claude-opus-4-6')).toBe(true);
    });

    it('detects dotted variant', () => {
      expect(isDeprecatedClaudeOpus46Model('claude-opus-4.6')).toBe(true);
    });

    it('detects anthropic/-prefixed variant', () => {
      expect(isDeprecatedClaudeOpus46Model('anthropic/claude-opus-4-6')).toBe(true);
    });

    it('returns false for unrelated models', () => {
      expect(isDeprecatedClaudeOpus46Model('claude-opus-4-5')).toBe(false);
      expect(isDeprecatedClaudeOpus46Model('claude-sonnet-4-5')).toBe(false);
      expect(isDeprecatedClaudeOpus46Model('gpt-5.6-luna')).toBe(false);
    });
  });
});
