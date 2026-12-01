import { render, screen } from '@testing-library/react';
import Guide from '../Guide';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, params?: Record<string, string>) =>
    params?.[0] != null ? `${key}:${params[0]}` : key,
}));

const baseSpecs = [
  { name: 'local', label: 'لوکال', privacy: 'local' },
  { name: 'smart', label: 'Smart' },
];
let mockSpecs: Array<{ name: string; label: string; privacy?: string }> = baseSpecs;
jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: { modelSpecs: { list: mockSpecs } } }),
}));

describe('API Guide', () => {
  afterEach(() => {
    mockSpecs = baseSpecs;
  });
  it('gives the base URL, groups models, and shows how to call local models', () => {
    render(<Guide />);
    const baseURL = `${window.location.origin}/api/agents/v1`;
    expect(screen.getAllByText((text) => text.includes(baseURL)).length).toBeGreaterThan(0);
    expect(screen.getByText('local')).toBeInTheDocument();
    expect(screen.getByText('smart')).toBeInTheDocument();
    expect(screen.getByText('com_api_guide_models_local')).toBeInTheDocument();
    expect(screen.getByText('com_api_guide_local_title')).toBeInTheDocument();
    expect(screen.getByText('com_api_guide_local_example:local')).toBeInTheDocument();
    const config = screen.getByText((text) => text.includes('capabilities: [tool_use]'));
    expect(config).toHaveTextContent(`apiBase: ${baseURL}`);
    expect(config).toHaveTextContent('model: local');
    expect(screen.getByRole('link', { name: '/api/docs' })).toHaveAttribute('href', '/api/docs');
    expect(screen.getByText('com_api_guide_tools')).toBeInTheDocument();
  });

  it('hides the translation guide when the user has no translation model', () => {
    render(<Guide />);
    expect(screen.queryByText('com_api_guide_translate_title:local-translate')).toBeNull();
  });

  it('shows how to call the translation model in its prompt format', () => {
    mockSpecs = [...baseSpecs, { name: 'local-translate', label: 'ترجمه لوکال', privacy: 'local' }];
    render(<Guide />);
    expect(screen.getByText('com_api_guide_translate_title:local-translate')).toBeInTheDocument();
    expect(screen.getByText('com_api_guide_translate_questions')).toBeInTheDocument();
    expect(screen.getByText('com_api_guide_translate_single')).toBeInTheDocument();
    const curl = screen.getByText(
      (text) => text.includes('"model": "local-translate"') && text.includes('curl'),
    );
    expect(curl).toHaveTextContent(
      'Please translate the following English text into Persian:\\n\\n\\nHello',
    );
    expect(screen.getByText((text) => text.includes('def translate('))).toHaveTextContent(
      'model="local-translate"',
    );
  });
});
