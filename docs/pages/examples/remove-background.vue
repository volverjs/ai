<script setup lang="ts">
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjRemoveBackgroundExample from '@/components/PjRemoveBackgroundExample.vue'
</script>

<template>
    <div class="w-full max-w-screen-lg mx-auto p-md">
        <PjHeader
            section="Examples"
            title="Remove background"
            description="Create a transparent PNG without uploading your photo."
        />
        <PjRemoveBackgroundExample />
        <PjFooter class="mt-xl" />
    </div>
</template>
