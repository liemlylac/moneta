import { Module } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { AppModule } from '../src/app.module.js';
import { HEALTH_PATH } from '../src/health/health.controller.js';

it('rejects when a provider factory throws, without exiting the process', async ({
  onTestFinished,
}) => {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit called');
  });
  onTestFinished(() => {
    exit.mockRestore();
  });
  const failure = new Error('factory failed');
  @Module({
    providers: [
      {
        provide: 'broken',
        useFactory: () => {
          throw failure;
        },
      },
    ],
  })
  class BrokenModule {}

  await expect(createApp({ modules: [BrokenModule] })).rejects.toBe(failure);
  expect(exit).not.toHaveBeenCalled();
});

it('registers AppModule with and without imports and exposes the health path', () => {
  @Module({})
  class Imported {}
  expect(AppModule.register()).toEqual({ module: AppModule, imports: [] });
  expect(AppModule.register([Imported])).toEqual({ module: AppModule, imports: [Imported] });
  expect(HEALTH_PATH).toBe('/_moneta/health');
});
