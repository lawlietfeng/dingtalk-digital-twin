import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import { VoiceCalibration } from './VoiceCalibration';

const api = {
  calibrationDraft: vi.fn().mockResolvedValue({ draft: '我看下，确认后回你。', model: 'test-model' }),
  saveCalibrationSample: vi.fn(),
  recordAutoReplySimulation: vi.fn(),
} as unknown as TwinApi;

describe('VoiceCalibration', () => {
  it('生成测试回复且不发送到钉钉', async () => {
    render(<VoiceCalibration api={api} tasks={[]} />);

    expect(screen.getByText(/整个过程不会发送到钉钉/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /生成测试回复/ }));

    expect(await screen.findByDisplayValue('我看下，确认后回你。')).toBeInTheDocument();
    expect(screen.getByText(/只生成文字，不发送/)).toBeInTheDocument();
  });
});
