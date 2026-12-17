<script setup lang="ts">
import { useHead } from '@unhead/vue'
import DefaultLayout from './layouts/default.vue'

useHead({
    titleTemplate: title =>
        title ? `${title} | @volverjs/ai` : '@volverjs/ai',
})
</script>

<template>
    <DefaultLayout />
</template>
