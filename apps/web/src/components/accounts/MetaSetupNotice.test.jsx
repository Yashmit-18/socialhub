// The Accounts setup notice: which Meta logins the server cannot start, and the shortest way to
// add Instagram accounts linked to Facebook Pages (two Facebook Login scopes).
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetaSetupNotice } from './MetaSetupNotice.jsx';

const PAGE_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
const HINT = /add instagram_basic and instagram_content_publish to META_FACEBOOK_SCOPES/;

const integration = ({ facebook = true, scopes = PAGE_SCOPES, unified = false } = {}) => ({
  facebook: {
    configured: facebook,
    ready: facebook,
    missing: facebook ? [] : ['META_APP_ID', 'META_APP_SECRET'],
    scopes: facebook ? scopes : null,
    usesLoginConfiguration: facebook && scopes === null,
  },
  instagram: { configured: false, ready: false, missing: ['INSTAGRAM_APP_ID'], scopes: null },
  instagramUnified: {
    configured: unified,
    ready: unified,
    missing: unified ? [] : ['META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID'],
  },
  checks: [],
});

describe('MetaSetupNotice', () => {
  it('stays away when Facebook Login also finds the Instagram accounts linked to Pages', () => {
    const { container } = render(
      <MetaSetupNotice
        integration={integration({
          scopes: [...PAGE_SCOPES, 'instagram_basic', 'instagram_content_publish'],
        })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('names the missing Instagram setting and the two scopes for Page-linked accounts', () => {
    render(<MetaSetupNotice integration={integration()} />);
    const notice = screen.getByRole('region', {
      name: 'Instagram Unified Login is not configured',
    });
    expect(notice).toHaveTextContent('META_INSTAGRAM_UNIFIED_LOGIN_CONFIG_ID');
    expect(notice).toHaveTextContent('Facebook connections keep working.');
    expect(notice).toHaveTextContent(HINT);
  });

  it('leaves the scope hint out when a login configuration decides the permissions', () => {
    render(<MetaSetupNotice integration={integration({ scopes: null })} />);
    expect(
      screen.getByRole('region', { name: 'Instagram Unified Login is not configured' }),
    ).not.toHaveTextContent(HINT);
  });

  it('asks for the whole Meta setup, without the hint, when Facebook Login is missing too', () => {
    render(<MetaSetupNotice integration={integration({ facebook: false })} />);
    const notice = screen.getByRole('region', { name: 'Meta setup required' });
    expect(notice).toHaveTextContent('Facebook Login (META_APP_ID and META_APP_SECRET)');
    expect(notice).not.toHaveTextContent(HINT);
  });

  it('stays away when Instagram Unified Login is configured', () => {
    const { container } = render(<MetaSetupNotice integration={integration({ unified: true })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
