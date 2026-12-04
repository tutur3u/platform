// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { isActivityOpen, isSpaceOwned } from './space-ownership';

afterEach(() => {
  document.body.innerHTML = '';
});

it('keeps Space for controls, text entry and marked surfaces', () => {
  document.body.innerHTML = `
    <div data-owns-space><canvas id="board"></canvas></div>
    <div contenteditable="plaintext-only" id="plain"></div>
    <div role="tab" id="tab"></div>
    <div role="option" id="option"></div>
    <div role="combobox" id="combo"></div>
    <div role="checkbox" id="check"></div>
    <div role="radio" id="radio"></div>
    <button id="button"><span id="label">Add 1 minute</span></button>
    <p id="text">Plain</p>`;
  for (const id of [
    'board',
    'plain',
    'tab',
    'option',
    'combo',
    'check',
    'radio',
    'label',
  ])
    expect(isSpaceOwned(document.getElementById(id)), id).toBe(true);
  expect(isSpaceOwned(document.getElementById('text'))).toBe(false);
  expect(isSpaceOwned(document.body)).toBe(false);
  expect(isSpaceOwned(null)).toBe(false);
  expect(isSpaceOwned(window)).toBe(false);
});

it('counts only visible activity layers as open', () => {
  expect(isActivityOpen()).toBe(false);
  document.body.innerHTML = '<div data-activity-id="a" inert></div>';
  expect(isActivityOpen()).toBe(false);
  document.body.innerHTML += '<div data-activity-id="b"></div>';
  expect(isActivityOpen()).toBe(true);
});
