<script setup lang="ts">
import { VvButton, VvIcon } from '@volverjs/ui-vue/components'
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAside } from '@/composables/useAside'
import { useTheme } from '@/composables/useTheme'

const { toggleDark, isThemeDark } = useTheme()
const { toggleAside, isAsideOpen } = useAside()
const mainEl = ref()

const route = useRoute()
const scrollToAnchor = () => {
    const target = route.hash && document.getElementById(route.hash.slice(1))
    if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    else if (mainEl.value) {
        mainEl.value.scrollTop = 0
    }
}
watch(route, () => {
    isAsideOpen.value = false
    scrollToAnchor()
}, { flush: 'post' })

const mainMenu = [{
    name: 'Get started',
    children: [{
        name: 'Setup',
        to: '/setup',
    }, {
        name: 'Translator',
        to: '/translator',
        isNew: false,
        isDraft: false,
    }, {
        name: 'Audio transcription',
        to: '/transcription',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Document reader',
        to: '/documents',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Image OCR',
        to: '/ocr',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Remove Background',
        to: '/remove-background',
        isNew: false,
        isDraft: false,
    }, {
        name: 'Semantic search',
        to: '/semantic-search',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Visual search',
        to: '/visual-search',
        isNew: true,
        isDraft: false,
    }],
}, {
    name: 'Examples',
    children: [{
        name: 'Translator',
        to: '/examples/translator',
        isNew: false,
        isDraft: false,
    }, {
        name: 'i18n playground',
        to: '/examples/i18n',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Audio transcription',
        to: '/examples/transcription',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Document reader',
        to: '/examples/documents',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Image OCR',
        to: '/examples/ocr',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Remove Background',
        to: '/examples/remove-background',
        isNew: false,
        isDraft: false,
    }, {
        name: 'Semantic search',
        to: '/examples/semantic-search',
        isNew: true,
        isDraft: false,
    }, {
        name: 'Visual search',
        to: '/examples/visual-search',
        isNew: true,
        isDraft: false,
    }],
}]

const packageVersion = __PACKAGE_VERSION__
</script>

<template>
    <div class="flex flex-col h-full relative">
        <nav
            class="flex border-b border-surface-3 p-16 items-center"
            aria-label="Top navigation"
        >
            <VvButton
                v-if="!route.meta.hiddenSidebar"
                modifiers="action-quiet"
                type="button"
                class="mr-sm md:none"
                title="Toggle menu"
                icon="menu"
                @click.stop="toggleAside()"
            />
            <RouterLink
                to="/setup"
                class="flex items-center"
                title="Go to home"
            >
                <img
                    src="/volverjs-ai-reduced.svg"
                    alt="Volver"
                    width="26"
                    height="26"
                    class="w-26 block mr-10"
                >
                <span class="text-18 font-semibold">@volverjs/ai</span>
            </RouterLink>
            <div class="ml-auto shrink-0">
                <span class="none xs:block text-xs text-word-3 px-sm">
                    v{{ packageVersion }}
                </span>
            </div>
            <div class="vv-button-group shrink-0 flex-nowrap">
                <button
                    type="button"
                    class="vv-button vv-button--action-quiet"
                    :title="isThemeDark ? 'Light mode' : 'Dark mode'"
                    @click.stop="toggleDark()"
                >
                    <VvIcon :name="isThemeDark ? 'sun' : 'light-off'" />
                </button>
                <a
                    href="https://github.com/volverjs/ai"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="vv-button vv-button--action-quiet"
                    title="GitHub"
                >
                    <VvIcon name="external-link" />
                </a>
            </div>
        </nav>
        <div class="flex flex-1 min-h-0">
            <div
                v-if="!route.meta.hiddenSidebar"
                class="off-canvas min-h-0"
                :class="{ 'off-canvas--open': isAsideOpen }"
            >
                <button
                    v-if="isAsideOpen"
                    type="button"
                    aria-label="Close navigation"
                    class="off-canvas__overlay"
                    @click.stop="toggleAside()"
                />
                <div
                    class="w-288 h-full border-r border-surface-3 off-canvas__aside bg-surface h-full overflow-y-auto"
                >
                    <nav
                        class="vv-nav vv-nav--sidebar p-lg"
                        aria-label="Main menu"
                    >
                        <ul class="vv-nav__menu">
                            <template
                                v-for="(section, sectionIndex) in mainMenu"
                                :key="sectionIndex"
                            >
                                <li class="vv-nav__item">
                                    <span
                                        :id="`section-${sectionIndex}`"
                                        class="vv-nav__heading-label"
                                    >
                                        {{ section.name }}
                                    </span>
                                    <ul
                                        v-if="section.children"
                                        class="vv-nav__menu"
                                        role="menu"
                                        :aria-labelledby="`section-${sectionIndex}`"
                                    >
                                        <li
                                            v-for="(
                                                child, childIndex
                                            ) in section.children"
                                            :key="childIndex"
                                            role="presentation"
                                            class="vv-nav__item"
                                        >
                                            <RouterLink
                                                class="vv-nav__item-label"
                                                :to="child.to"
                                                tabindex="0"
                                                role="menuitem"
                                            >
                                                {{ child.name }}
                                                <div
                                                    v-if="
                                                        child.isNew
                                                            || child.isDraft
                                                    "
                                                    class="flex gap-8 ml-auto"
                                                >
                                                    <span
                                                        v-if="child.isNew"
                                                        class="vv-badge vv-badge--sm vv-badge--info"
                                                    >new</span>
                                                    <span
                                                        v-if="child.isDraft"
                                                        class="vv-badge vv-badge--sm vv-badge--gray"
                                                    >draft</span>
                                                </div>
                                            </RouterLink>
                                        </li>
                                    </ul>
                                </li>
                                <li
                                    v-if="sectionIndex < mainMenu.length - 1"
                                    class="vv-nav__separator"
                                    aria-hidden="true"
                                />
                            </template>
                        </ul>
                    </nav>
                </div>
            </div>
            <main ref="mainEl" class="bg-surface-1 flex-1 overflow-y-auto">
                <RouterView v-slot="{ Component }" :key="route.path">
                    <template v-if="Component">
                        <Transition mode="out-in">
                            <div :key="route.path">
                                <Suspense @resolve="scrollToAnchor">
                                    <component :is="Component" />
                                </Suspense>
                            </div>
                        </Transition>
                    </template>
                </RouterView>
            </main>
        </div>
    </div>
</template>

<style lang="scss">
	.off-canvas {
		position: relative;
		z-index: var(--z-fixed);

		&__aside {
			position: absolute;
			top: 0;
			bottom: 0;
			left: 0;
			will-change: transform;
			transition: var(--transition-transform);
			translate: -100%;
			z-index: 1;
		}

		&__overlay {
			position: absolute;
			inset: 0;
			z-index: 1;
			will-change: opacity;
			transition: var(--transition-opacity);
			opacity: 0;
			background: rgb(0 0 0 / 10%);
		}

		&--open {
			position: fixed;
			inset: 0;

			.off-canvas__aside {
				translate: 0;
				box-shadow: var(--shadow-xl);
			}

			.off-canvas__overlay {
				opacity: 1;
			}
		}

		@include media-breakpoint-up('md', $breakpoints) {
			position: relative;

			.off-canvas__aside {
				position: relative;
				translate: 0;
			}
		}
	}
</style>
