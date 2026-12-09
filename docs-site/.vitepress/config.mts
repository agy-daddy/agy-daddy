import { defineConfig } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';
import { tokenizeSearchText } from './search-tokenize';

export default withMermaid(
  defineConfig({
    title: 'Agy-Daddy',
    description: '100% Zero-Patch CDP Plugin Host & Official Plugin Ecosystem for Google Antigravity Desktop',
    base: '/agy-daddy/',
    cleanUrls: true,
    lastUpdated: true,
    ignoreDeadLinks: false,

    sitemap: {
      hostname: 'https://agy-daddy.github.io/agy-daddy/'
    },

    head: [
      ['link', { rel: 'icon', type: 'image/svg+xml', href: '/agy-daddy/logo.svg' }],
      ['meta', { name: 'theme-color', content: '#a78bfa' }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:title', content: 'Agy-Daddy — Zero-Patch CDP Plugin Host for Antigravity' }],
      [
        'meta',
        {
          property: 'og:description',
          content:
            'Extend Google Antigravity Desktop without modifying app.asar: 15 official T0 plugins, 3 reviewed T1 plugins, Discover marketplace, and isolated-world SDK.'
        }
      ]
    ],

    themeConfig: {
      logo: '/logo.svg',
      socialLinks: [{ icon: 'github', link: 'https://github.com/agy-daddy/agy-daddy' }],
      search: {
        provider: 'local',
        options: {
          miniSearch: {
            options: {
              tokenize: tokenizeSearchText
            }
          },
          locales: {
            zh: {
              translations: {
                button: {
                  buttonText: '搜索文档',
                  buttonAriaLabel: '搜索文档'
                },
                modal: {
                  noResultsText: '无法找到相关结果',
                  resetButtonTitle: '清除查询条件',
                  footer: {
                    selectText: '选择',
                    navigateText: '切换',
                    closeText: '关闭'
                  }
                }
              }
            }
          }
        }
      }
    },

    locales: {
      root: {
        label: 'English',
        lang: 'en-US',
        themeConfig: {
          nav: [
            { text: 'Guide', link: '/guide/overview', activeMatch: '/guide/' },
            { text: 'Plugins', link: '/guide/plugins', activeMatch: '/guide/plugins' },
            { text: 'Plugin Dev', link: '/dev/quick-start', activeMatch: '/dev/' },
            { text: 'Contributing', link: '/contributing/', activeMatch: '/contributing/' },
            { text: 'Releases', link: 'https://github.com/agy-daddy/agy-daddy/releases' }
          ],
          sidebar: {
            '/guide/': [
              {
                text: 'Getting Started',
                items: [
                  { text: 'Overview & Architecture', link: '/guide/overview' },
                  { text: 'Installation & Usage', link: '/guide/installation' },
                  { text: 'Official & Registry Plugins', link: '/guide/plugins' },
                  { text: 'Project Lifecycle Console', link: '/guide/lifecycle' },
                  { text: 'PC Web & Mobile Remote', link: '/guide/remote-and-web' }
                ]
              }
            ],
            '/dev/': [
              {
                text: 'Plugin Development',
                items: [
                  { text: 'Quick Start & Manifest', link: '/dev/quick-start' },
                  { text: 'v1.2.0 Open Host APIs', link: '/dev/host-apis' },
                  { text: 'Testing & Registry Submission', link: '/dev/testing-and-publishing' }
                ]
              }
            ],
            '/contributing/': [
              {
                text: 'Contributing',
                items: [{ text: 'Monorepo & PR Workflow', link: '/contributing/' }]
              }
            ]
          },
          editLink: {
            pattern: 'https://github.com/agy-daddy/agy-daddy/edit/main/docs-site/:path',
            text: 'Edit this page on GitHub'
          },
          footer: {
            message: 'Released under the MIT License.',
            copyright: 'Copyright © 2026 Agy-Daddy Contributors'
          }
        }
      },
      zh: {
        label: '简体中文',
        lang: 'zh-CN',
        link: '/zh/',
        themeConfig: {
          nav: [
            { text: '指南', link: '/zh/guide/overview', activeMatch: '/zh/guide/' },
            { text: '插件生态', link: '/zh/guide/plugins', activeMatch: '/zh/guide/plugins' },
            { text: '插件开发', link: '/zh/dev/quick-start', activeMatch: '/zh/dev/' },
            { text: '协作开发', link: '/zh/contributing/', activeMatch: '/zh/contributing/' },
            { text: '版本发布', link: 'https://github.com/agy-daddy/agy-daddy/releases' }
          ],
          sidebar: {
            '/zh/guide/': [
              {
                text: '快速入门',
                items: [
                  { text: '项目概览与架构', link: '/zh/guide/overview' },
                  { text: '安装与日常使用', link: '/zh/guide/installation' },
                  { text: '官方与注册表插件全景', link: '/zh/guide/plugins' },
                  { text: '项目全生命周期控制台', link: '/zh/guide/lifecycle' },
                  { text: 'PC Web 与手机远程协同', link: '/zh/guide/remote-and-web' }
                ]
              }
            ],
            '/zh/dev/': [
              {
                text: '插件开发',
                items: [
                  { text: '快速上手与清单规范', link: '/zh/dev/quick-start' },
                  { text: 'v1.2.0 开放底座接口', link: '/zh/dev/host-apis' },
                  { text: '测试、门禁与发布到注册表', link: '/zh/dev/testing-and-publishing' }
                ]
              }
            ],
            '/zh/contributing/': [
              {
                text: '协作开发',
                items: [{ text: 'Monorepo 与 PR 协作规范', link: '/zh/contributing/' }]
              }
            ]
          },
          editLink: {
            pattern: 'https://github.com/agy-daddy/agy-daddy/edit/main/docs-site/:path',
            text: '在 GitHub 上编辑此页'
          },
          docFooter: {
            prev: '上一页',
            next: '下一页'
          },
          outline: {
            label: '页面导航'
          },
          lastUpdated: {
            text: '最后更新于'
          },
          returnToTopLabel: '回到顶部',
          sidebarMenuLabel: '菜单',
          darkModeSwitchLabel: '主题',
          lightModeSwitchTitle: '切换到浅色模式',
          darkModeSwitchTitle: '切换到深色模式',
          langMenuLabel: '多语言',
          footer: {
            message: '基于 MIT 许可协议开源。',
            copyright: 'Copyright © 2026 Agy-Daddy Contributors'
          }
        }
      }
    },

    mermaid: {
      theme: 'neutral'
    }
  })
);
