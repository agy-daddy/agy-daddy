import DefaultTheme from 'vitepress/theme';
import type { Theme } from 'vitepress';
import { onMounted, watch, nextTick } from 'vue';
import { useRoute } from 'vitepress';
import mediumZoom from 'medium-zoom';
import ScreenshotGallery from './components/ScreenshotGallery.vue';
import { tokenizeSearchText } from '../search-tokenize';
import {
  isZhPath,
  persistLanguagePreference,
  setupLanguagePreference,
  stripBase
} from './lang-redirect';
import './custom.css';

const theme: Theme = {
  extends: DefaultTheme,
  enhanceApp({ app, siteData }) {
    app.component('ScreenshotGallery', ScreenshotGallery);
    const searchOpts = siteData?.value?.themeConfig?.search?.options;
    if (searchOpts) {
      searchOpts.miniSearch = {
        ...searchOpts.miniSearch,
        options: {
          ...searchOpts.miniSearch?.options,
          tokenize: tokenizeSearchText
        }
      };
    }
    setupLanguagePreference('/agy-daddy/');
  },
  setup() {
    const route = useRoute();
    let zoom: ReturnType<typeof mediumZoom> | null = null;
    const initZoom = () => {
      zoom?.close();
      zoom?.detach();
      zoom = mediumZoom('.vp-doc img:not(.no-zoom), .agy-gallery-thumb img', {
        background: 'rgba(15, 13, 24, 0.86)',
        margin: 16
      });
    };

    onMounted(() => {
      initZoom();
    });

    watch(
      () => route.path,
      (to, from) => {
        if (typeof window !== 'undefined' && from && to && to !== from) {
          const prevIsZh = isZhPath(stripBase(from, '/agy-daddy/'));
          const nextIsZh = isZhPath(stripBase(to, '/agy-daddy/'));
          if (prevIsZh !== nextIsZh) {
            persistLanguagePreference(nextIsZh ? 'zh' : 'en');
          }
        }
        nextTick(() => initZoom());
      }
    );
  }
};

export default theme;
