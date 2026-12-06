<script setup lang="ts">
import { computed } from 'vue';
import { withBase } from 'vitepress';

interface GalleryItem {
  file: string;
  titleEn: string;
  titleZh: string;
  descEn: string;
  descZh: string;
}

const props = defineProps<{
  lang?: 'en' | 'zh';
}>();

const isZh = computed(() => props.lang === 'zh');

const items: GalleryItem[] = [
  {
    file: '/screenshots/topbar-and-popover.png',
    titleEn: 'Unified Topbar & Quota Popover',
    titleZh: '统一顶栏与配额浮窗',
    descEn: 'Shadow DOM telemetry capsules (usage, quota, cli, proxy, customizations) with live countdowns.',
    descZh: 'Shadow DOM 遥测胶囊（用量、配额、终端、代理、自定义）与实时倒计时。'
  },
  {
    file: '/screenshots/discover-marketplace.png',
    titleEn: 'In-Host Discover Marketplace',
    titleZh: '宿主内 Discover 插件市场',
    descEn: 'Browse official and community sources, filter by trust tier (T0/T1/T2), and install with one click.',
    descZh: '浏览官方与社区源，按信任等级（T0/T1/T2）筛选并一键安装管理。'
  },
  {
    file: '/screenshots/customizations-center.png',
    titleEn: 'Customizations Center (20K Budget)',
    titleZh: '自定义项增强中心（20K 预算）',
    descEn: 'Manage global and workspace .agents/ Skills, Rules, Hooks, MCP, and 20K context budget.',
    descZh: '统一管理全局与工作区 .agents/ 下的 Skills、Rules、Hooks、MCP 与 20K 上下文预算。'
  },
  {
    file: '/screenshots/right-sidebar-git-review.png',
    titleEn: 'Right Sidebar: Git Diff Review',
    titleZh: '右侧栏：Git Diff 审批',
    descEn: 'File & hunk-level Accept/Revert with automatic recovery points and GitHub Issue/PR views.',
    descZh: '文件与 Hunk 级 Accept/Revert（自动保存恢复点）及 GitHub Issue/PR 视图。'
  },
  {
    file: '/screenshots/right-sidebar-external-agent.png',
    titleEn: 'Right Sidebar: External Agents (pi-agent)',
    titleZh: '右侧栏：外部 Agent（pi-agent）',
    descEn: 'Connect local CLI agents via host.agents with runtime detection and selective context handoff.',
    descZh: '通过 host.agents 接入本地 CLI Agent，支持环境检测与上下文交接。'
  },
  {
    file: '/screenshots/settings-center.png',
    titleEn: 'Native Settings & Notifications',
    titleZh: '原生设置中心与通知通道',
    descEn: 'Declarative plugin schemas, notification channels, and redacted credential storage.',
    descZh: '在 Antigravity 设置弹窗内渲染声明式插件配置、通知开关与脱敏凭证存储。'
  },
  {
    file: '/screenshots/pc-web-workbench.png',
    titleEn: 'PC Web Workbench (18767)',
    titleZh: 'PC Web 工作台（18767）',
    descEn: 'Three-column browser workbench with live chat, workspace tree, Git Diff, and host console.',
    descZh: '三栏浏览器工作台，集成实时对话、工作区文件树、Git Diff 与底座控制台。'
  },
  {
    file: '/screenshots/mobile-remote-pwa.png',
    titleEn: 'Mobile Remote PWA (18765)',
    titleZh: '移动端远程 PWA（18765）',
    descEn: 'Responsive mobile client with Git worktree switching, staging, and Cloudflare Tunnel.',
    descZh: '响应式移动端界面，支持 Git Worktree 切换、暂存提交与 Cloudflare 隧道。'
  }
];
</script>

<template>
  <section class="agy-gallery-section">
    <div class="agy-gallery-grid">
      <article v-for="item in items" :key="item.file" class="agy-gallery-card">
        <div class="agy-gallery-thumb">
          <img
            :src="withBase(item.file)"
            :alt="isZh ? item.titleZh : item.titleEn"
            loading="lazy"
          />
        </div>
        <div class="agy-gallery-meta">
          <h3>{{ isZh ? item.titleZh : item.titleEn }}</h3>
          <p>{{ isZh ? item.descZh : item.descEn }}</p>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.agy-gallery-section {
  margin: 1.5rem 0 2.5rem;
}

.agy-gallery-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 1.25rem;
}

.agy-gallery-card {
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  overflow: hidden;
  background: var(--vp-c-bg-soft);
  display: flex;
  flex-direction: column;
  transition: border-color 0.2s ease, transform 0.2s ease;
}

.agy-gallery-card:hover {
  border-color: var(--vp-c-brand-3);
  transform: translateY(-2px);
}

.agy-gallery-thumb {
  background: var(--vp-c-bg-alt);
  aspect-ratio: 16 / 10;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.agy-gallery-thumb img {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  cursor: zoom-in;
  border: none;
  border-radius: 0;
}

.agy-gallery-meta {
  padding: 0.9rem 1rem 1rem;
}

.agy-gallery-meta h3 {
  margin: 0 0 0.35rem;
  font-size: 0.98rem;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.agy-gallery-meta p {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
</style>
